# The live heart: equations, constants and check

Code: `web/src/sim/live.ts` (heart and nerves), `web/src/sim/ecg.ts` (ECG line), `web/src/heart/shares.ts` (what each wall pumps).
It runs in the browser. Method: explicit Euler, step dt = 0.001 s, with the flow through the left valves treated implicitly.
Units: mL, mmHg, s.

## Blood

Six volumes change with time `t`. `Q` is a flow, in mL a second.

    dV_LV/dt = Q_fill - Q_out          left lower chamber
    dV_a/dt  = Q_out  - Q_body         body arteries
    dV_v/dt  = Q_body - Q_back         body veins
    dV_RV/dt = Q_back - Q_lung         right lower chamber
    dV_pa/dt = Q_lung - Q_through      lung arteries
    dV_pv/dt = Q_through - Q_fill      lung veins

    Q_out  = max(0, P_LV - P_a) / 0.01        Q_lung    = max(0, P_RV - P_pa) / 0.01
    Q_body = (P_a - P_v) / R_s(t)             Q_through = (P_pa - P_pv) / 0.112
    Q_back = max(0, P_v - P_RV) / 0.008       Q_fill    = max(0, P_pv - P_LV) / 0.008

    P_a = V_a / C_a    P_v = (V_v + 396.2 x_v) / 56.07    P_pa = V_pa / 16.56    P_pv = V_pv / 25.37

Volumes of the vessels are those above their unstretched volume. The total never changes (tested).

## Pressure in a chamber

    P = e(t) E (V - V0) + (1 - e(t)) P_full (exp(3 (V - V0) / (V_full - V0)) - 1) / (exp(3) - 1)

`e(t)` rises and falls once a beat as half cosines: up in 0.3 sqrt(T / 0.9) s, down in half of that, T the length of the beat.
V0 = 10 mL (assumed).

## A wall without blood

Supply areas (American Heart Association, 17 areas, 16 used): front 1, 2, 7, 8, 13, 14; right 3, 4, 9, 10, 15; side 5, 6, 11,
12, 16. The left main is front and side together. For each supply area k:

    dm_k/dt = (shut_k - m_k) / 10                      how much of the wall has stopped, 0 to 1
    f = 0.95 (sum of m_k SV_k + min(m) SV_base) / SV   share of the chamber that makes no force
    P_LV uses V' = (V_LV - f W) / (1 - f)              W = full volume of the last beat

SV_k is measured on the patient's own surface: area times inward movement, summed over the inner wall. SV_base is the rest of
the stroke. This is the two-part chamber used for regional loss of blood. In isolated dog hearts such a loss moved the
end-systolic line to the right with nearly the same slope (Circulation Research 1983; 52:170-178). Here the slope also rises a
little, because the still wall is held at its filled size and does not bulge. A bulging wall would pump less than we show.

The muscle with open arteries keeps its strength s until its supply pressure falls out of the range in which the heart's
arteries can hold their flow (60 to 200 mmHg, Klabunde, cvphysiology.com):

    ds/dt = (min(1, (mean P_a - P_pv) / 60) - s) / 10

This is what lets a failing heart run down: lower pressure, weaker muscle, lower pressure.

## The nerves

Pressure sensors in the neck, the centre and its two kinds of nerve, after Ursino 1998 (Am J Physiol, Heart Circ Physiol, pp.
1733-1747). The constants were read from the OpenCRS code (MIT licence), not checked against the paper itself.

    2.076 dP~/dt = P_a - P~  (+ 0.8 dP_a/dt, applied through the same filter)
    f_s  = (2.52 + 47.78 u) / (1 + u),            u = exp((P~ - 92) / 11.76)
    f_e  = 2.1 + (16.11 - 2.1) exp(-0.0675 f_s)   speeds up and tightens
    f_v  = (3.2 + 6.3 w) / (1 + w),               w = exp((f_s - 25) / 7.06)     slows the pulse

With s_e = ln(f_e - 2.66 + 1), each answer x follows `tau dx/dt = signal(t - delay) - signal at rest - x`:

| Answer | Delay, s | tau, s | Strength |
| --- | --- | --- | --- |
| Squeeze, left and right | 2 | 8 | 0.475 (of 1.4), 0.282 (of 0.7), as a share of rest |
| Small arteries (four beds side by side) | 2 | 2 | 0.695, 1.94, 2.47, 4.47 (on 2.49, 1.655, 5.27, 3.51), as a share of rest |
| Veins | 5 | 20 | 396.2 mL |
| Pulse, fast nerves | 2 | 2 | -0.13 s |
| Pulse, slowing nerve | 0.2 | 1.5 | +0.09 s |

The next beat lasts T = 60 / 67 - 0.13 x_fast + 0.09 x_slow, never under 0.33 s or over 2 s.

## Fitting one patient

E, P_full, R_s, C_a and the amount of blood are found by running the heart at rest and correcting them until it gives the MRI's
left volumes and 120/80, within 0.3. Targets that nobody measured: 5 mmHg in the body's veins, 10 in the lung veins, pulse 67.
The right chamber fills to its MRI volume and pumps what the left pumps.

## ECG line

McSharry 2003 (ECGSYN, PhysioNet), the published angles, heights and widths for P, Q, R, S, T:

    dz/dt = (2 pi / T) sum of -a_i d_i exp(-d_i^2 / (2 b_i^2)) - z

Scaled to about 1.1 mV. We made the height independent of the pulse. A wall without blood adds one more wave after S, up to
0.2 mV: assumed, near the height doctors use as a sign of a shut artery.

## Check against our earlier model

Front artery shut, five patients, 120 s, nothing tuned: blood left after a beat within 4 mL; share pumped out 3 to 5 points
higher; upper pressure 1 mmHg lower to 7 higher in four and 12 lower in one; pulse 68 to 71 against a fixed 100. The earlier
model has no nerves. Per patient numbers are in the task report, not here.

## What it does not do

- It does not know when the rhythm breaks. Most sudden deaths in a heart attack come from that, so a pump that holds on here
  does not mean a person would live.
- No right chamber weakness, no slow pulse from a shut right artery, no leaking valves, no small bypass arteries.
- No lasting damage: when an artery is opened again the wall recovers fully, however long it was shut.
- Weak hearts often have tired nerve answers; these are an average healthy person's.
