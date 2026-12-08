# FieldFox RECCO RF Analyzer

## Author and university

I am Thomas W. Askharoun, Electrical Engineering, The Pennsylvania State University.

## Project overview

I developed this local measurement console to examine frequency-domain recordings from my RECCO harmonic-radar experiment. I can inspect a single measured bin, compare captures on a common frequency grid, or reproduce a candidate decision from the original CSV. I keep the instrument export as my primary evidence.

![My measurement workspace at 1920 × 1080](docs/workspace-1920.png)

## Engineering motivation

I wanted to answer a narrow question reproducibly. How far above nearby spectral levels is the strongest measured bin around 1832 MHz? A narrow feature can come from the measurement environment, transmitter, receiver, or test article. I need experimental controls before I can attribute it to a tag.

## Project objectives

I preserve the analyzer output byte for byte, compute derived quantities independently, and keep replay timing separate from acquisition timing. I use the same parser for imported, recorded, and newly discovered files.

## Experimental system overview

I use external antennas and a Keysight FieldFox N9914B to examine received spectra. I have frequency and measured level at each sample. I do not have synchronized transmit power, a propagation model, antenna pointing angles, complex baseband samples, or time-of-flight observations in these files. I cannot recover range, bearing, velocity, tag count, or location from them.

## Keysight FieldFox N9914B

I use the spectrum-analyzer measurement from the N9914B. Keysight lists this B-series combination analyzer with a 6.5 GHz maximum frequency. I treat the detector, attenuator, video bandwidth and resolution bandwidth as capture-specific instrument settings whenever the export identifies them. [Keysight B-series model overview](https://helpfiles.keysight.com/csg/B_Series_FieldFox_WebHelp/Chapter_1_Overview.htm)

## Measurement acquisition

I use the existing USBTMC routines for formatted file transfer and direct trace reads. In native mode I require the instrument's internal directory and an unused scratch name. I copy the definite-length data block verbatim. In direct SA mode I read the trace, start, stop and point count, and restore the previous transfer format. I can use Ethernet SCPI on TCP port 5025 for direct SA reads. I use Hold on the analyzer when I need a particular displayed sweep. Repeated reads alone do not establish independent physical acquisitions.

## Original CSV file structure

I recognize a native export by its leading exclamation-mark records. I retain the embedded time strings and metadata, use the frequency and primary trace columns, and check the declared point count and paired BEGIN/END markers when present. I ignore the analyzer's blank auxiliary traces. I require the exact direct header **frequency_Hz,trace_value** and two values per row. I reject nonfinite values, nonincreasing axes, malformed rows, and traces with fewer than two samples. A syntactically complete direct file carries no expected count, so I cannot establish whether its last rows were lost.

I display direct values in unspecified level units by default. I enable **Interpret direct traces as dBm** only if I know the acquisition settings for the loaded direct recordings. This setting applies to the library as a whole. I never infer a unit from a negative value.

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

I run the analysis service independently of the Node.js interface. I use a content digest to identify captures and a bounded deque for live history. I cache parsed files by path, size and modification time. I retain up to 64 library entries in the active window and cap each imported file at 8 MiB. I preserve archived files beyond the display window.

## Technology stack

I use Python, NumPy, SciPy, Pydantic, PyVISA, FastAPI and Uvicorn for acquisition and analysis. I use Next.js, React, strict TypeScript, Zustand, Tailwind utilities, layered Bootstrap form controls and utilities, Lucide icons, locally served Barlow Condensed and IBM Plex Mono, and Canvas 2D for display. I project the three-dimensional view onto Canvas. I use ResizeObserver, device-pixel scaling, typed frequency arrays and scheduled redraws. I use Git for version control, pytest for numerical and transport checks, and Playwright for browser verification.

## Mathematical foundation

I use the following notation throughout my analysis.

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

I apply each reduction to its stated sample set. I report unavailable results for absent prerequisites. I retain raw arrays when I change a threshold, smoothing coefficient, reference recording, or display limit.

## Frequency-domain analysis

$$
f_{\mathrm{MHz},i}=f_i/10^6,\qquad
\Delta f_i=f_{i+1}-f_i,\qquad
\Delta f_{\rm med}=\operatorname{median}_i(\Delta f_i)
$$

$$
B=f_{\max}-f_{\min},\qquad f_c=(f_{\min}+f_{\max})/2
$$

I calculate these quantities directly from the ordered Hz axis. I compare adjacent differences to their median with NumPy's allclose test (relative tolerance $10^{-9}$ and absolute tolerance $10^{-8}$ Hz). I retain a nonuniform grid and report its uniformity separately. In all three supplied files I obtain 1800–1900 MHz, midpoint 1850 MHz, span 100 MHz, 401 points and median spacing 250 kHz.

## Candidate signal analysis

$$
A=\{i:1831.50\le f_{\mathrm{MHz},i}\le1832.75\},\quad
R=\{i:1825\le f_{\mathrm{MHz},i}<1830\ \lor\ 1835<f_{\mathrm{MHz},i}\le1840\}
$$

$$
j=\operatorname*{argmax}_{i\in A}x_i,\quad
P_{\rm peak}=x_j,\quad f_{\rm peak}=f_j,\quad
P_{\rm base}=\operatorname{median}_{i\in R}x_i
$$

$$
C=P_{\rm peak}-P_{\rm base},\qquad \text{candidate}=[C\ge t],\qquad t_{\rm default}=10\ {\rm dB}
$$

I choose the first maximum in a tie and concatenate the reference samples before taking their median. I still report a peak with no reference bins and a baseline with no target bins. I require both sets and confirmed dBm units for a dB threshold decision. I can report a numerical difference in unspecified units for the direct CSV.

$$
i_{\rm ref}=\operatorname*{argmin}_i |f_i-1805.7\times10^6|,\qquad
\Delta f_{\rm offset}=f_{\rm peak}-1832\times10^6
$$

I distinguish my nearest-bin reference readout from my offset relative to the nominal candidate center. In the first file I read −77.24918729 dBm at 1805.75 MHz and obtain a candidate offset of −500 kHz. I report the actual nearest frequency even when the requested frequency lies outside the scan.

## Statistical signal processing

$$
\bar x=\frac{1}{N}\sum_i x_i,\quad
\sigma=\sqrt{\frac{1}{N}\sum_i(x_i-\bar x)^2},\quad m=Q_{50}
$$

$$
\mathrm{MAD}=\operatorname{median}_i|x_i-m|,\quad
s_r=1.4826\,\mathrm{MAD},\quad z_i=(x_i-m)/s_r
$$

I calculate population statistics over measured levels. I export the per-bin robust z-scores and report the score at the candidate bin. I also export the five percentiles restricted to my selected frequency interval. I use the normal-distribution consistency factor 1.4826 as a scale convention. It does not establish Gaussian noise or sample independence. I leave the z-score unavailable for zero MAD. In the first file I obtain a standard deviation of 5.0910 dB and MAD of 2.8565 dB.

$$
T=\operatorname{median}(x_R)+k_r\,1.4826\,\operatorname{median}_{i\in R}|x_i-\operatorname{median}(x_R)|
$$

I calculate this separate statistical level on the adjacent reference bins. With $k_r=3$ I obtain −61.1674 dBm in the first recording. I leave it unavailable for an empty reference set. I assign no false-alarm probability.

$$
h=(N-1)q/100,\quad j=\lfloor h\rfloor,\quad
Q_q=x_{(j)}+(h-j)(x_{(\lceil h\rceil)}-x_{(j)}),\quad
\mathrm{IQR}=Q_{75}-Q_{25}
$$

I apply NumPy's linearly interpolated percentiles to zero-based sorted levels for $q=5,25,50,75,95$. I obtain a first-file IQR of 5.7832 dB. I use a level histogram of finite samples and label counts as observations.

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

I require confirmed dBm inputs and positive power for a logarithm. I calculate the linear mean over my selected interval by subtracting the maximum in dB before exponentiation and adding it back after the logarithm. For the first full sweep I obtain −69.3594 dBm. The arithmetic mean of its logarithmic readings is −71.5840 dBm. I convert its candidate peak to $8.1499\times10^{-7}$ mW or $8.1499\times10^{-10}$ W.

## Spectral characteristics

$$
p_i=\frac{w_i}{\sum_{j\in I}w_j},\quad w_i\propto 10^{P_i/10},\quad
\mu_f=\sum_{i\in I}p_i f_i,\quad
\sigma_f=\sqrt{\sum_{i\in I}p_i(f_i-\mu_f)^2}
$$

$$
H=-\frac{\sum_{i:p_i>0}p_i\ln p_i}{\ln N}
$$

I select an inclusive frequency interval in Hz. I use equal bin observations on irregular grids as well, so the weight distribution depends on sample placement. I omit the centroid and spread for an empty interval or unknown power units and omit entropy for a single selected sample. I obtain 1849.395756 MHz, 28.448836 MHz and 0.933921 across the entire first sweep. These quantities describe a sampled distribution.

$$
\mathrm{prominence}=P_{\rm peak}-\max(P_L,P_R)
$$

I use SciPy's local peak identification and prominence bases on the full measured trace. I report prominence only when the selected candidate bin qualifies as a local peak. For the first recording the difference to its higher base is 30.4110 dB.

$$
P_3=P_{\rm peak}-3\ {\rm dB},\quad
f_\times=f_j+(f_{j+1}-f_j)\frac{P_3-P_j}{P_{j+1}-P_j},\quad
B_{\rm apparent}=f_R-f_L
$$

I search outward on each side for the first measured crossing and interpolate in dB versus Hz. Here $j$ and $j+1$ denote the adjacent samples bracketing a crossing. I require a local peak in dBm and both crossings. I obtain about 486.34 kHz in the first recording. I interpret this result in light of the analyzer RBW and sampled slope.

## Background comparison

$$
D_{i,\rm dB}=P_{i,\rm current}-P_{i,\rm reference},\qquad
D_{i,\rm mW}=W_{i,\rm current}-W_{i,\rm reference}
$$

I manually choose a reference and check the frequency coordinates and unit labels for equality. I preserve a signed linear difference and label the difference between two dBm readings as a logarithmic ratio in dB. My reference selection records an operator choice. It cannot certify a tag-free background. I leave incompatible differences unavailable.

$$
\mathrm{RMSD}=\sqrt{\frac1N\sum_i(x_i-y_i)^2},\quad
D_{\rm norm}=\frac{\mathrm{RMSD}}{\max(x,y)-\min(x,y)}
$$

$$
r=\frac{\sum_i(x_i-\bar x)(y_i-\bar y)}
{\sqrt{\sum_i(x_i-\bar x)^2\sum_i(y_i-\bar y)^2}}
$$

I obtain $r=-0.02142$, RMSD 7.19477 dB and normalized RMSD 0.22533 for the two native recordings. At 1800 MHz, subtracting the first from the third yields +2.45129 dB or a signed difference of $3.83789\times10^{-8}$ mW. I compare paired bins in the correlation matrix. RMSD has level-difference units. I normalize by the pooled level span for a dimensionless comparison. I leave normalized RMSD unavailable for zero span and correlation unavailable for a constant trace.

## Measurement persistence

$$
P_{\max,i}=\max_k P_{ki},\quad P_{\min,i}=\min_kP_{ki},\quad
\bar P_i=\frac1K\sum_kP_{ki},\quad y_{ki}=\alpha P_{ki}+(1-\alpha)y_{k-1,i}
$$

I initialize each exponential mean with the first compatible trace and require $0<\alpha\le1$. I perform average hold and exponential smoothing in measured-level space, which is logarithmic for dBm data. These curves use the loaded compatible recordings in library order.

$$
F_{\rm observed}=100\frac{\sum_{k=1}^K[C_k\ge t]}{K},\quad
\Delta f_k=f_{\rm peak,k}-f_{\rm peak,k-1},\quad
v_{f,k}=\frac{\Delta f_k}{t_k-t_{k-1}}
$$

I count valid unique recordings in the compatible group. I leave the fraction unavailable for $K=0$. At the default setting one of the two native recordings qualifies, giving 50%. I use sweep index for ordering. I calculate frequency change in Hz between adjacent entries, and Hz/s only with two timezone-aware trace timestamps and positive elapsed seconds. Neither pair adjacent to the direct file supports this rate. I interpret frequency change as spectral drift. Replay loops add no observations.

$$
S=100\min\left(1,\max\left(0,\frac{C-C_{\min}}{C_{\max}-C_{\min}}\right)\right)
$$

I map valid dB contrast to a segmented display using ordered operator-selected limits. The default 0–20 dB limits produce 43.46% for the first file. I interpret this as a meter-scale position.

## Visualization mathematics

I map each measured frequency into a screen interval and clip the displayed level to the selected bounds. I retain the underlying samples when a trace exceeds the display scale.

$$
u_i=(f_i-f_{\min})/(f_{\max}-f_{\min}),\qquad
a_i=\min(1,\max(0,(P_i-P_{\min})/(P_{\max}-P_{\min})))
$$

I map a Cartesian point to $x=L+u_i(R-L)$ and $y=B_s-a_i(B_s-T_s)$, where $L,R,T_s,B_s$ are screen-edge coordinates in pixels. I use this projection for spectrum traces, focused inspection, and cursor markers. I use the original frequency coordinates for nonuniform sweeps.

## Polar coordinate transformation

$$
\theta_i=\theta_{\rm start}+u_i\theta_{\rm span},\quad
r_i=r_{\rm inner}+a_i(r_{\rm outer}-r_{\rm inner})
$$

$$
x_i=x_c+r_i\sin\theta_i,\qquad y_i=y_c-r_i\cos\theta_i
$$

I measure this angle clockwise from screen-up. In Canvas I use the equivalent screen-right convention by subtracting $\pi/2$ from that angle. I leave a 30-degree gap in the default 330-degree span to distinguish the frequency endpoints. I use frequency as angle because frequency is the available independent variable. I label radius in level units and use a minimum radius of one fifth of the outer radius. I can compare earlier traces at reduced opacity or fill radial segments with intensity colors.

## Waterfall generation

$$
H_{ij}=\sum_k [e_j\le P_{ki}<e_{j+1}]
$$

I draw one waterfall band per compatible recording, with actual sweep indices and measured level as color. I show the selected sweep beneath the bands so sparse history remains readable. In frequency persistence I instead accumulate observations into 32 amplitude intervals with edges $e_j$. I include the final right edge in the last bin. I divide counts by compatible observations for display color. In polar waterfall I use successive radii for sweep order and the same frequency angle convention.

## Three-dimensional visualization

$$
X=u\cos\phi-t\sin\phi,\qquad Y=u\sin\phi+t\cos\phi
$$

I center normalized frequency $u$ and normalized sweep index $t$, scale the sweep-depth axis, and rotate them by camera angle $\phi$. I project $X$ horizontally and a combination of $Y$ and measured level vertically. I use color for level, mouse drag for rotation, and the wire display to connect corresponding frequency samples. I use sweep index even when adjacent acquisitions have unknown time separation.

## Measurement uncertainty

I report display precision separately from measurement uncertainty. I have no uncertainty budget for antenna gain, cable loss, propagation, coupling, analyzer calibration, or transmitter power in these recordings. I cannot convert received power to distance without an independently justified physical model and calibration.

## Resolution bandwidth limitations

I distinguish the spacing of adjacent reported frequencies from the bandwidth of the analyzer's measurement filter. I observed 250 kHz spacing and a reported 1 MHz RBW in each native export. Neighboring points can therefore reflect overlapping filter responses. I use average level, relative moments, and interpolated crossings as descriptive quantities. I cannot sum the bins to obtain absolute integrated channel power from these files.

## Experimental data analysis

I evaluate the supplied recordings with their original target and reference intervals. I compare the resulting peaks, baselines and differences with regression values to absolute tolerance $10^{-7}$ in the displayed MHz and level units. I independently check the actual frequency spacing, known-unit conversions and missing-unit behavior.

## Results from the three supplied CSV files

| Recording | Candidate MHz | Peak level | Median baseline | Difference | Default decision |
|---|---:|---:|---:|---:|---|
| FieldFox_20261202_162633_535088.csv | 1831.50 | −60.88849055 dBm | −69.58006535 dBm | 8.69157480 dB | Below threshold |
| FieldFox_20261202_162634_547576_direct.csv | 1832.00 | −61.74484070 | −71.29226005 | 9.54741935 level units | Insufficient unit information |
| FieldFox_20261202_162830_928406.csv | 1832.00 | −59.65592260 dBm | −70.98070584 dBm | 11.32478324 dB | Candidate |

I observed a threshold crossing in the third file. I have no matching tag-present/tag-absent labels with which to establish the source of that feature.

## Dashboard interface

I use orange to identify the active display, green for measurement geometry, cyan for readouts, and multicolor traces for measured amplitude. I select among fifteen modes from each channel header. I can expand a panel, move the split through Layout, or select a single, horizontal, vertical, four-panel, or large-plus-two arrangement. I use the right rail for the candidate decision and ten selectable instrument readings.

![My console at 1366 × 768](docs/workspace-1366.png)

[My 2560 × 1440 capture](docs/workspace-2560.png)

## User controls

| Control | How I use it |
|---|---|
| Source | I select a recorded file or import an unchanged copy by file picker or drop. |
| Connect | I select USB or Ethernet and start acquisition. I use Disconnect to end the worker. |
| Play, Pause, Restart | I cycle recordings, freeze selection, or return to the first sweep. |
| Previous, Next, timeline, speed | I navigate by recording index. Playback speed changes presentation timing. |
| Record | I archive newly observed live traces while recording is enabled. |
| Zoom, Layout | I change the active panel's frequency window or reset its camera. |
| Display | I set level bounds, history length, scroll offset, intensity, inset, rotation, wire rendering and visible traces. |
| Analysis | I configure unit interpretation, threshold, adaptive multiplier, EMA, weighted interval, comparison reference and meter limits. |
| Readouts | I select individual measurements and compact spacing. |
| Export | I download separate JSON containing raw arrays, analysis, settings and the selected reference. |

I click a spectral point to pin a marker and another to inspect a delta. I use the comparison difference option to inspect a reference subtraction and the linear option for signed mW differences. I keep browser preferences in local storage.

## Hardware connection

I connect the analyzer's Mini-USB device port using a data cable and install a compatible native VISA runtime with USBTMC support. For Ethernet I enter the instrument's private LAN IP and select SA on the analyzer. I keep the application services on loopback even when the instrument is on my LAN.

I retain the standalone entry points for acquisition and for adjusting instrument settings through the original live plot.

~~~powershell
.\.venv\Scripts\python .\capture_fieldfox.py
.\.venv\Scripts\python .\capture_fieldfox.py --direct
.\.venv\Scripts\python .\visualize_live.py 192.168.1.20
~~~

## Installation

I install Python with pip and Node.js with npm, then install the application into this project directory. I use the locked npm dependency tree and a project-local Python virtual environment. I need internet access for initial installation. Fonts and scripts are served locally afterward.

~~~powershell
.\setup.ps1
~~~

## Running the application

~~~powershell
.\start.ps1
~~~

I open **http://127.0.0.1:3000**. I leave PowerShell running and press Ctrl+C to end the session. I can set the FIELDFOX_DATA environment variable before launch to choose an existing recording directory. I use the project root by default. I keep the legacy replay server on port 8765 stopped while I use FastAPI on that port.

## Project directory structure

| Path | What I keep there |
|---|---|
| engine.py / service.py | I parse files, calculate results, manage acquisition, and expose the API. |
| app/ | I implement the React workspace, instrument styling, typed data models and Canvas displays. |
| capture_fieldfox.py / visualize_live.py | I retain USB transfer routines and the Ethernet instrument controls. |
| dashboard.py / dashboard.html / visualize.py | I preserve the original standalone tools. |
| recordings/ | I keep imported and recorded CSV copies separately from supplied files. |
| tests/ / browser/ / docs/ | I maintain numerical tests, browser checks and actual screenshots. |
| .github/workflows/check.yml | I define the automated build and verification steps. |

## API documentation

I use the interactive local API description at **http://127.0.0.1:8765/docs**. I use the following endpoints through the Next.js proxy except for the WebSocket, which connects directly to port 8765.

| Endpoint | How I use it |
|---|---|
| POST /api/analysis | I send JSON settings, optional selected/reference digest and live flag. I receive sweeps, selected index, compatible-group products, hardware status and skipped-file diagnostics. |
| POST /api/import | I send raw CSV bytes and an optional x-name header. I receive a SHA-256 capture ID. |
| POST /api/connect | I send transport, host and native fields to start a background acquisition session. |
| POST /api/disconnect | I request cancellation after the current instrument operation. |
| POST /api/record?enabled=true | I enable recording in a connected live session. I send false to stop. |
| WS /events | I receive change notifications checked every three seconds and refresh analysis on changes. |

## Testing and validation

~~~powershell
.\.venv\Scripts\python -m pytest -q
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build
npx.cmd playwright install chromium
npm.cmd test
~~~

I run browser checks with ports 3000 and 8765 available. I use the production build at 1366 × 768, 1920 × 1080 and 2560 × 1440. I check controls and display switching in Chromium and generate the screenshots shown here. I test the direct USB sequence with a simulated device and exercise disconnected acquisition separately. I have not verified an end-to-end session on a physical analyzer as part of this software validation.

## Troubleshooting

I check the API diagnostics if a file is missing from the console. I inspect the declared count, delimiters, units and monotonic axis before importing it again. I expect a dash for missing metadata and ineligible metrics. For native USB capture I check internal storage and any existing temp_out.csv before retrying. For a VISA discovery error I check Device Manager, the data cable, native driver and Python architecture. For an occupied port I stop my earlier console session before relaunching.

## Current limitations

I use exact frequency-grid agreement for binwise comparison. I treat byte-identical recordings as one observation, so I conservatively merge indistinguishable held reads. Conversely, different file encodings can produce different digests for numerically identical traces. I preserve source timestamps verbatim and do not infer absolute acquisition time from filenames. I cannot verify calibration, source attribution or physical independence from a CSV alone. I have not benchmarked sustained frame rate or long-duration live acquisition on physical hardware.

## Future development

I would evaluate physical USB and Ethernet behavior over long sessions, characterize instrument timing and response, and collect separately documented control measurements before drawing experimental conclusions about a tag.

## References

I verified the instrument model and frequency coverage against the manufacturer's B-series overview and N9914B product documentation. [Keysight FieldFox B-series overview](https://helpfiles.keysight.com/csg/B_Series_FieldFox_WebHelp/Chapter_1_Overview.htm) · [Keysight N9914B product documentation](https://www.keysight.com/us/en/product/N9914B/fieldfox-b-handheld-rf-analyzer-6-5-ghz.html)
