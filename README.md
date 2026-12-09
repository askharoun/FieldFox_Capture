# FieldFox RECCO RF Analyzer

## Author and university

 We are Thomas W. Askharoun, and David J. Sepko, Electrical Engineering, The Pennsylvania State University.

## Project overview

We developed this local measurement console to examine frequency-domain recordings from our RECCO harmonic-radar experiment. We can inspect a single measured bin, compare captures on a common frequency grid, or reproduce a candidate decision from the original CSV. We keep the instrument export as our primary evidence.

![Our measurement workspace at 1920 × 1080](docs/workspace-1920.png)

## Engineering motivation

We wanted to answer a narrow question reproducibly. How far above nearby spectral levels is the strongest measured bin around 1832 MHz? A narrow feature can come from the measurement environment, transmitter, receiver, or test article. We need experimental controls before we can attribute it to a tag.

## Project objectives

We preserve the analyzer output byte for byte, compute derived quantities independently, and keep replay timing separate from acquisition timing. We use the same parser for imported, recorded, and newly discovered files.

## Experimental system overview

We use external antennas and a Keysight FieldFox N9914B to examine received spectra. We have frequency and measured level at each sample. We do not have synchronized transmit power, a propagation model, antenna pointing angles, complex baseband samples, or time-of-flight observations in these files. We cannot recover range, bearing, velocity, tag count, or location from them.

## Keysight FieldFox N9914B

We use the spectrum-analyzer measurement from the N9914B. Keysight lists this B-series combination analyzer with a 6.5 GHz maximum frequency. We treat the detector, attenuator, video bandwidth and resolution bandwidth as capture-specific instrument settings whenever the export identifies them. [Keysight B-series model overview](https://helpfiles.keysight.com/csg/B_Series_FieldFox_WebHelp/Chapter_1_Overview.htm)

## Measurement acquisition

We use the existing USBTMC routines for formatted file transfer and direct trace reads. In native mode we require the instrument's internal directory and an unused scratch name. We copy the definite-length data block verbatim. In direct SA mode we read the trace, start, stop and point count, and restore the previous transfer format. We can use Ethernet SCPI on TCP port 5025 for direct SA reads. We use Hold on the analyzer when we need a particular displayed sweep. Repeated reads alone do not establish independent physical acquisitions.

## Original CSV file structure

We recognize a native export by its leading exclamation-mark records. We retain the embedded time strings and metadata, use the frequency and primary trace columns, and check the declared point count and paired BEGIN/END markers when present. We ignore the analyzer's blank auxiliary traces. We require the exact direct header **frequency_Hz,trace_value** and two values per row. We reject nonfinite values, nonincreasing axes, malformed rows, and traces with fewer than two samples. A syntactically complete direct file carries no expected count, so we cannot establish whether its last rows were lost.

We display direct values in unspecified level units by default. We enable **Interpret direct traces as dBm** only if we know the acquisition settings for the loaded direct recordings. This setting applies to the library as a whole. We never infer a unit from a negative value.

## Software architecture

~~~mermaid
flowchart LR
  USB[USB instrument] --> VISA[PyVISA capture]
  LAN[Ethernet instrument] --> SCPI[SCPI reader]
  VISA --> P[Python parser]
  SCPI --> P
  CSV[Immutable CSV library] --> P
  P --> N[NumPy and SciPy]
  N --> A[FastAPI analysis]
  A --> J[Next.js local proxy]
  J --> R[React instrument console]
  A -. change notification .-> R
  R --> E[Separate JSON analysis export]
~~~

We run the analysis service independently of the Node.js interface. We use a content digest to identify captures and a bounded deque for the 64 most recent live sweeps. We parse files when requested without retaining an analysis cache. The acquisition count continues beyond this display window. We cap each imported file at 8 MiB and preserve archived files beyond the display window.

## Technology stack

We use Python, NumPy, SciPy, Pydantic, PyVISA, FastAPI and Uvicorn for acquisition and analysis. We use Next.js, React, strict TypeScript, Zustand, Tailwind utilities, layered Bootstrap form controls and utilities, Lucide icons, locally served Barlow Condensed and IBM Plex Mono, and Canvas 2D for display. We project the three-dimensional view onto Canvas. We use ResizeObserver, device-pixel scaling, typed frequency arrays and scheduled redraws. We use Git for version control, pytest for numerical and transport checks, and Playwright for browser verification.

## Mathematical foundation

We use the following notation throughout our analysis.

| Symbol | Meaning | Units |
|---|---|---|
| $i,j,k,N,K$ | Bin indices, recording index, selected bin count, eligible sweep count | counts |
| $f_i,f_c,B,\Delta f_i$ | Sample frequency, midpoint, span, adjacent spacing | Hz unless labeled MHz |
| $x_i,P_i$ | Primary measured level, or a level with confirmed power units | exported level or dBm |
| $A,R,I$ | Candidate, reference and selected analysis index sets | indices |
| $m,\bar x,\sigma,s_r$ | Median, arithmetic mean, population deviation, robust scale | level units |
| $Q_q,q$ | Quantile and percentile rank | level units, percent |
| $C,t,T,k_r$ | Contrast, decision threshold, adaptive level, reference scale multiplier | dB or raw difference, dB, level, dimensionless |
| $W_i,w_i,p_i$ | Linear power, linear weight, normalized weight | mW, proportional to mW, dimensionless |
| $\mu_f,\sigma_f,H$ | Weighted centroid, spread, normalized entropy | Hz, Hz, dimensionless |
| $P_L,P_R,f_L,f_R$ | Base levels or crossing levels as specified, crossing frequencies | level, Hz |
| $x,y,D,r,\alpha$ | Compared arrays, difference, correlation, smoothing coefficient | level, level, dimensionless, dimensionless |
| $u,a,\theta,r_i,x_c,y_c$ | Normalized frequency and level, screen angle, radius, screen center | unitless, radians, pixels |
| $S,C_{\min},C_{\max}$ | Relative meter value and its display limits | percent, dB |

We apply each reduction to its stated sample set. We report unavailable results for absent prerequisites. We retain raw arrays when we change a threshold, smoothing coefficient, reference recording, or display limit.

## Frequency-domain analysis

$$
f_{\mathrm{MHz},i}=f_i/10^6,\qquad
\Delta f_i=f_{i+1}-f_i,\qquad
\Delta f_{\rm med}=\operatorname{median}_i(\Delta f_i)
$$

$$
B=f_{\max}-f_{\min},\qquad f_c=(f_{\min}+f_{\max})/2
$$

We calculate these quantities directly from the ordered Hz axis. We compare adjacent differences to their median with NumPy's allclose test (relative tolerance $10^{-9}$ and absolute tolerance $10^{-8}$ Hz). We retain a nonuniform grid and report its uniformity separately. In all three supplied files we obtain 1800–1900 MHz, midpoint 1850 MHz, span 100 MHz, 401 points and median spacing 250 kHz.

## Candidate signal analysis

$$
A=\{i:1831.50\le f_{\mathrm{MHz},i}\le1832.75\},\quad
R=\{i:1825\le f_{\mathrm{MHz},i}<1830\ \lor\ 1835<f_{\mathrm{MHz},i}\le1840\}
$$

$$
j=\operatorname*{argmin}_{i\in A}|f_i-1832\times10^6|,\quad
P_{\rm target}=x_j,\quad f_{\rm target}=f_j,\quad
P_{\rm base}=\operatorname{median}_{i\in R}x_i
$$

$$
C=P_{\rm target}-P_{\rm base},\qquad \text{candidate}=[C\ge t],\qquad t_{\rm default}=10\ {\rm dB}
$$

We choose the measured bin nearest 1832 MHz within the candidate interval, breaking a distance tie toward the lower frequency. We concatenate the reference samples before taking their median. We still report the target level with no reference bins and a baseline with no target bins. We require both sets and confirmed dBm units for a dB threshold decision. We can report a numerical difference in unspecified units for the direct CSV.

$$
i_{\rm ref}=\operatorname*{argmin}_i |f_i-1832\times10^6|,\qquad
\Delta f_{\rm offset}=f_{\rm target}-1832\times10^6
$$

We use 1832 MHz as the target for the nearest-bin readout and the candidate decision. In the first file We read −64.40014606 dBm at 1832.00 MHz and obtain a target offset of 0 kHz. We report the actual nearest frequency even when the requested frequency lies outside the scan.

## Statistical signal processing

$$
\bar x=\frac{1}{N}\sum_i x_i,\quad
\sigma=\sqrt{\frac{1}{N}\sum_i(x_i-\bar x)^2},\quad m=Q_{50}
$$

$$
\mathrm{MAD}=\operatorname{median}_i|x_i-m|,\quad
s_r=1.4826\,\mathrm{MAD},\quad z_i=(x_i-m)/s_r
$$

We calculate population statistics over measured levels. We export the per-bin robust z-scores and report the score at the candidate bin. We also export the five percentiles restricted to our selected frequency interval. We use the normal-distribution consistency factor 1.4826 as a scale convention. It does not establish Gaussian noise or sample independence. We leave the z-score unavailable for zero MAD. In the first file we obtain a standard deviation of 5.0910 dB and MAD of 2.8565 dB.

$$
T=\operatorname{median}(x_R)+k_r\,1.4826\,\operatorname{median}_{i\in R}|x_i-\operatorname{median}(x_R)|
$$

We calculate this separate statistical level on the adjacent reference bins. With $k_r=3$ we obtain −61.1674 dBm in the first recording. We leave it unavailable for an empty reference set. We assign no false-alarm probability.

$$
h=(N-1)q/100,\quad j=\lfloor h\rfloor,\quad
Q_q=x_{(j)}+(h-j)(x_{(\lceil h\rceil)}-x_{(j)}),\quad
\mathrm{IQR}=Q_{75}-Q_{25}
$$

We apply NumPy's linearly interpolated percentiles to zero-based sorted levels for $q=5,25,50,75,95$. We obtain a first-file IQR of 5.7832 dB. We use a level histogram of finite samples and label counts as observations.

## Power conversion

$$
W_i=10^{P_{i,\mathrm{dBm}}/10}\ {\rm mW},\qquad
P_{i,\mathrm W}=10^{(P_{i,\mathrm{dBm}}-30)/10}\ {\rm W},\qquad
P_{\rm dBm}=10\log_{10}(W/1\,{\rm mW})
$$

$$
\overline{W}=\frac1N\sum_iW_i,\qquad
P_{\rm avg,dBm}=10\log_{10}(\overline W/1\,{\rm mW})
$$

We require confirmed dBm inputs and positive power for a logarithm. We calculate the linear mean over our selected interval by subtracting the maximum in dB before exponentiation and adding it back after the logarithm. For the first full sweep We obtain −69.3594 dBm. The arithmetic mean of its logarithmic readings is −71.5840 dBm. We convert its target level to $3.6307\times10^{-7}$ mW or $3.6307\times10^{-10}$ W.

## Spectral characteristics

$$
p_i=\frac{w_i}{\sum_{j\in I}w_j},\quad w_i\propto 10^{P_i/10},\quad
\mu_f=\sum_{i\in I}p_i f_i,\quad
\sigma_f=\sqrt{\sum_{i\in I}p_i(f_i-\mu_f)^2}
$$

$$
H=-\frac{\sum_{i:p_i>0}p_i\ln p_i}{\ln N}
$$

We select an inclusive frequency interval in Hz. We use equal bin observations on irregular grids as well, so the weight distribution depends on sample placement. We omit the centroid and spread for an empty interval or unknown power units and omit entropy for a single selected sample. We obtain 1849.395756 MHz, 28.448836 MHz and 0.933921 across the entire first sweep. These quantities describe a sampled distribution.

$$
\mathrm{prominence}=P_{\rm target}-\max(P_L,P_R)
$$

We use SciPy's local peak identification and prominence bases on the full measured trace. We report prominence only when the target bin qualifies as a local peak. The target bin in the first recording is not a local peak, so prominence is unavailable.

$$
P_3=P_{\rm target}-3\ {\rm dB},\quad
f_\times=f_j+(f_{j+1}-f_j)\frac{P_3-P_j}{P_{j+1}-P_j},\quad
B_{\rm apparent}=f_R-f_L
$$

We search outward on each side for the first measured crossing and interpolate in dB versus Hz. Here $j$ and $j+1$ denote the adjacent samples bracketing a crossing. We require a local peak in dBm and both crossings. The first recording's target bin is not a local peak, so this width is unavailable.

## Background comparison

$$
D_{i,\rm dB}=P_{i,\rm current}-P_{i,\rm reference},\qquad
D_{i,\rm mW}=W_{i,\rm current}-W_{i,\rm reference}
$$

We manually choose a reference and check the frequency coordinates and unit labels for equality. We preserve a signed linear difference and label the difference between two dBm readings as a logarithmic ratio in dB. Our reference selection records an operator choice. It cannot certify a tag-free background. We leave incompatible differences unavailable.

$$
\mathrm{RMSD}=\sqrt{\frac1N\sum_i(x_i-y_i)^2},\quad
D_{\rm norm}=\frac{\mathrm{RMSD}}{\max(x,y)-\min(x,y)}
$$

$$
r=\frac{\sum_i(x_i-\bar x)(y_i-\bar y)}
{\sqrt{\sum_i(x_i-\bar x)^2\sum_i(y_i-\bar y)^2}}
$$

We obtain $r=-0.02142$, RMSD 7.19477 dB and normalized RMSD 0.22533 for the two native recordings. At 1800 MHz, subtracting the first from the third yields +2.45129 dB or a signed difference of $3.83789\times10^{-8}$ mW. We compare paired bins in the correlation matrix. RMSD has level-difference units. We normalize by the pooled level span for a dimensionless comparison. We leave normalized RMSD unavailable for zero span and correlation unavailable for a constant trace.

## Measurement persistence

$$
P_{\max,i}=\max_k P_{ki},\quad P_{\min,i}=\min_kP_{ki},\quad
\bar P_i=\frac1K\sum_kP_{ki},\quad y_{ki}=\alpha P_{ki}+(1-\alpha)y_{k-1,i}
$$

We initialize each exponential mean with the first compatible trace and require $0<\alpha\le1$. We perform average hold and exponential smoothing in measured-level space, which is logarithmic for dBm data. These curves use the loaded compatible recordings in library order.

$$
F_{\rm observed}=100\frac{\sum_{k=1}^K[C_k\ge t]}{K},\quad
\Delta f_k=f_{\rm target,k}-f_{\rm target,k-1},\quad
v_{f,k}=\frac{\Delta f_k}{t_k-t_{k-1}}
$$

We count valid unique recordings in the compatible group. We leave the fraction unavailable for $K=0$. At the default setting one of the two native recordings qualifies, giving 50%. We use sweep index for ordering. We calculate frequency change in Hz between adjacent entries, and Hz/s only with two timezone-aware trace timestamps and positive elapsed seconds. Neither pair adjacent to the direct file supports this rate. We interpret frequency change as spectral drift. Replay loops add no observations.

$$
S=100\min\left(1,\max\left(0,\frac{C-C_{\min}}{C_{\max}-C_{\min}}\right)\right)
$$

We map valid dB contrast to a segmented display using ordered operator-selected limits. The default 0–20 dB limits produce 43.46% for the first file. We interpret this as a meter-scale position.

## Visualization mathematics

We map each measured frequency into a screen interval and clip the displayed level to the selected bounds. We retain the underlying samples when a trace exceeds the display scale.

$$
u_i=(f_i-f_{\min})/(f_{\max}-f_{\min}),\qquad
a_i=\min(1,\max(0,(P_i-P_{\min})/(P_{\max}-P_{\min})))
$$

We map a Cartesian point to $x=L+u_i(R-L)$ and $y=B_s-a_i(B_s-T_s)$, where $L,R,T_s,B_s$ are screen-edge coordinates in pixels. We use this projection for spectrum traces, focused inspection, and cursor markers. We use the original frequency coordinates for nonuniform sweeps.

## Polar coordinate transformation

$$
\theta_i=\theta_{\rm start}+u_i\theta_{\rm span},\quad
r_i=r_{\rm inner}+a_i(r_{\rm outer}-r_{\rm inner})
$$

$$
x_i=x_c+r_i\sin\theta_i,\qquad y_i=y_c-r_i\cos\theta_i
$$

We measure this angle clockwise from screen-up. In Canvas we use the equivalent screen-right convention by subtracting $\pi/2$ from that angle. We leave a 30-degree gap in the default 330-degree span to distinguish the frequency endpoints. We use frequency as angle because frequency is the available independent variable. We label radius in level units and use a minimum radius of one fifth of the outer radius. We can compare earlier traces at reduced opacity or fill radial segments with intensity colors.

## Waterfall generation

$$
H_{ij}=\sum_k [e_j\le P_{ki}<e_{j+1}]
$$

We draw one waterfall band per compatible recording, with actual sweep indices and measured level as color. We show the selected sweep beneath the bands so sparse history remains readable. In frequency persistence we instead accumulate observations into 32 amplitude intervals with edges $e_j$. We include the final right edge in the last bin. We divide counts by compatible observations for display color. In polar waterfall we use successive radii for sweep order and the same frequency angle convention.

## Three-dimensional visualization

$$
X=u\cos\phi-t\sin\phi,\qquad Y=u\sin\phi+t\cos\phi
$$

We center normalized frequency $u$ and normalized sweep index $t$, scale the sweep-depth axis, and rotate them by camera angle $\phi$. We project $X$ horizontally and a combination of $Y$ and measured level vertically. We use color for level, mouse drag for rotation, and the wire display to connect corresponding frequency samples. We use sweep index even when adjacent acquisitions have unknown time separation.

## Measurement uncertainty

We report display precision separately from measurement uncertainty. We have no uncertainty budget for antenna gain, cable loss, propagation, coupling, analyzer calibration, or transmitter power in these recordings. We cannot convert received power to distance without an independently justified physical model and calibration.

## Resolution bandwidth limitations

We distinguish the spacing of adjacent reported frequencies from the bandwidth of the analyzer's measurement filter. We observed 250 kHz spacing and a reported 1 MHz RBW in each native export. Neighboring points can therefore reflect overlapping filter responses. We use average level, relative moments, and interpolated crossings as descriptive quantities. We cannot sum the bins to obtain absolute integrated channel power from these files.

## Experimental data analysis

We evaluate the supplied recordings with their target and reference intervals. We compare the resulting target levels, baselines and differences with regression values to absolute tolerance $10^{-7}$ in the displayed MHz and level units. We independently check the actual frequency spacing, known-unit conversions and missing-unit behavior.

## Results from the three supplied CSV files

| Recording | Target MHz | Target level | Median baseline | Difference | Default decision |
|---|---:|---:|---:|---:|---|
| FieldFox_20261202_162633_535088.csv | 1832.00 | −64.40014606 dBm | −69.58006535 dBm | 5.17991929 dB | Below threshold |
| FieldFox_20261202_162634_547576_direct.csv | 1832.00 | −61.74484070 | −71.29226005 | 9.54741935 level units | Insufficient unit information |
| FieldFox_20261202_162830_928406.csv | 1832.00 | −59.65592260 dBm | −70.98070584 dBm | 11.32478324 dB | Candidate |

We observed a threshold crossing in the third file. We have no matching tag-present/tag-absent labels with which to establish the source of that feature.

## Dashboard interface

We use orange to identify the active display, green for measurement geometry, cyan for readouts, and multicolor traces for measured amplitude. We select among fifteen modes from each channel header. We can expand a panel, move the split through Layout, or select a single, horizontal, vertical, four-panel, or large-plus-two arrangement. We use the right rail for the candidate decision and ten selectable instrument readings.

![Our console at 1366 × 768](docs/workspace-1366.png)

[Our 2560 × 1440 capture](docs/workspace-2560.png)

## User controls

| Control | How we use it |
|---|---|
| Source | we select a recorded file or import an unchanged copy by file picker or drop. |
| Connect | we select USB or Ethernet and start acquisition. We use Disconnect to end the worker. |
| Play, Pause, Restart | we cycle recordings, freeze selection, or return to the first sweep. |
| Previous, Next, timeline, speed | we navigate by recording index. Playback speed changes presentation timing. |
| Record | we archive newly observed live traces while recording is enabled. |
| Zoom, Layout | we change the active panel's frequency window or reset its camera. |
| Display | we set level bounds, history length, scroll offset, intensity, inset, rotation, wire rendering and visible traces. |
| Analysis | we configure unit interpretation, threshold, adaptive multiplier, EMA, weighted interval, comparison reference and meter limits. |
| Readouts | we select individual measurements and compact spacing. |
| Export | we download separate JSON containing raw arrays, analysis, settings and the selected reference. |

We click a spectral point to pin a marker and another to inspect a delta. We use the comparison difference option to inspect a reference subtraction and the linear option for signed mW differences. We keep browser preferences in local storage.

## Hardware connection

We connect the analyzer's Mini-USB device port using a data cable and install a compatible native VISA runtime with USBTMC support. For Ethernet we enter the instrument's private LAN IP and select SA on the analyzer. We keep the application services on loopback even when the instrument is on our LAN.

We retain the standalone entry points for acquisition and for adjusting instrument settings through the original live plot.

~~~powershell
.\.venv\Scripts\python .\capture_fieldfox.py
.\.venv\Scripts\python .\capture_fieldfox.py --direct
.\.venv\Scripts\python .\visualize_live.py 192.168.1.20
~~~

## Installation

We install Python with pip and Node.js with npm, then install the application into this project directory. We use the locked npm dependency tree and a project-local Python virtual environment. We need internet access for initial installation. Fonts and scripts are served locally afterward.

~~~powershell
.\setup.ps1
~~~

## Running the application

~~~powershell
.\start.ps1
~~~

We open **http://127.0.0.1:3000**. We leave PowerShell running and press Ctrl+C to end the session. We can set the FIELDFOX_DATA environment variable before launch to choose an existing recording directory. We use the project root by default. We keep the legacy replay server on port 8765 stopped while we use FastAPI on that port.

## Project directory structure

| Path | What we keep there |
|---|---|
| engine.py / service.py | We parse files, calculate results, manage acquisition, and expose the API. |
| app/ | We implement the React workspace, instrument styling, typed data models and Canvas displays. |
| capture_fieldfox.py / visualize_live.py | We retain USB transfer routines and the Ethernet instrument controls. |
| dashboard.py / dashboard.html / visualize.py | We preserve the original standalone tools. |
| recordings/ | We keep imported CSV copies and one SQLite file for each recorded acquisition run. |
| tests/ / browser/ / docs/ | We maintain numerical tests, browser checks and actual screenshots. |
| .github/workflows/check.yml | We define the automated build and verification steps. |

## API documentation

We use the interactive local API description at **http://127.0.0.1:8765/docs**. We use the following endpoints through the Next.js proxy except for the WebSocket, which connects directly to port 8765.

| Endpoint | How we use it |
|---|---|
| POST /api/analysis | We send JSON settings, optional selected/reference digest and live flag. We receive sweeps, selected index, compatible-group products, hardware status and skipped-file diagnostics. |
| POST /api/import | We send raw CSV bytes and an optional x-name header. We receive a SHA-256 capture ID. |
| POST /api/connect | We send transport, host and native fields to start a background acquisition session. |
| POST /api/disconnect | We request cancellation after the current instrument operation. |
| POST /api/record?enabled=true | We enable recording in a connected live session. We send false to stop. |
| GET /api/runs | We list saved runs and their full capture counts. |
| POST /api/run-window | We seek to a capture in a saved run and load a 64-sweep display window around it. |
| WS /live | We receive each distinct live sweep in acquisition order and its current hardware status. |
| WS /events | We receive file and hardware change notifications for the replay library. |

## Testing and validation

~~~powershell
.\.venv\Scripts\python -m pytest -q
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build
npx.cmd playwright install chromium
npm.cmd test
~~~

We run browser checks with ports 3000 and 8765 available. We use the production build at 1366 × 768, 1920 × 1080 and 2560 × 1440. We check controls and display switching in Chromium and generate the screenshots shown here. We test the direct USB sequence with a simulated device and exercise disconnected acquisition separately. We also completed a short Ethernet acquisition on the connected N9914B using binary trace transfer; the service reached LIVE without an error and disconnected cleanly.

## Troubleshooting

We check the API diagnostics if a file is missing from the console. We inspect the declared count, delimiters, units and monotonic axis before importing it again. We expect a dash for missing metadata and ineligible metrics. For native USB capture we check internal storage and any existing temp_out.csv before retrying. For a VISA discovery error we check Device Manager, the data cable, native driver and Python architecture. For an occupied port we stop our earlier console session before relaunching.

## Current limitations

We use exact frequency-grid agreement for binwise comparison. We treat byte-identical recordings as one observation, so We conservatively merge indistinguishable held reads. Conversely, different file encodings can produce different digests for numerically identical traces. We preserve source timestamps verbatim and do not infer absolute acquisition time from filenames. We cannot verify calibration, source attribution or physical independence from a CSV alone. Short Ethernet tests showed that binary transfer is much faster than ASCII transfer, but the number of distinct physical sweeps per second varies with instrument settings. We have not benchmarked long-duration acquisition on physical hardware.

## Future development

We would evaluate physical USB and Ethernet behavior over long sessions, characterize instrument timing and response, and collect separately documented control measurements before drawing experimental conclusions about a tag.

## References

We verified the instrument model and frequency coverage against the manufacturer's B-series overview and N9914B product documentation. [Keysight FieldFox B-series overview](https://helpfiles.keysight.com/csg/B_Series_FieldFox_WebHelp/Chapter_1_Overview.htm) · [Keysight N9914B product documentation](https://www.keysight.com/us/en/product/N9914B/fieldfox-b-handheld-rf-analyzer-6-5-ghz.html)
