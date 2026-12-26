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

## The starved wall

The wall an artery feeds carries no force of its own once it is starved, but it is still a wall: the pressure inside the
chamber pushes it out in the same beat in which the rest squeezes. The chamber is therefore two parts side by side at the
same pressure, as in the two-compartment wall of Walmsley and others (PMC9130776, CC BY): a living share 1 - f and a dead
share f. With the dead part's own volume W,

    living volume = (V - f W) / (1 - f)
    dW/dt = (P_chamber - P_passive(W)) / (slope of P_passive at W) / 0.05 s

so W settles where its own stretch alone balances the pressure. The 0.05 s is assumed; the stiffness of the dead part is
taken to be the living wall's, which is true in the first hours and not later, once scar forms.

## Muscle that dies

Measured in dogs whose coronary artery was tied off for a set time (Reimer, Lowe, Rasmussen and Jennings, *Circulation*
1977;56:786-794, the wavefront of ischaemic cell death): of the muscle that artery fed, 38% was dead at 40 minutes, 57% at
3 hours, 71% at 6 hours and 85% at 24 hours, with nothing dead in the first 20 minutes. Between those points the share is
taken along a straight line against ln(time). It never falls: opening the artery again brings back only what has not died.

## Oxygen, the brain and breathing

Equations and constants as in the OpenCRS engine this project already uses (Ursino and Magosso's cardiorespiratory model),
with carbon dioxide held at its resting value, because there is no equation for it here.

    S = P^2.6 / (P^2.6 + 26.6^2.6)              C = 0.00134 x 150 S + 3.03e-5 P      mL of oxygen in each mL of blood
    dP_lung/dt = (VA (150 - P_lung) - 713 Q (C_a - C_vein)) / 2.5 L
    V dC/dt = Q (C_a - C) - what that organ uses                                     body, brain and heart muscle
    VA = 0.067 (1 + 4.72e-9 (104 - P_artery)^4.9) L a second

| Part | Blood it gets at rest | Oxygen it uses | Blood it holds |
| --- | --- | --- | --- |
| Whole body | what the heart pumps | 250 mL a minute | 0.25 L |
| Brain | 15% of 5 L a minute | 55.5 mL a minute | 75 mL |
| Heart muscle | 5% of 5 L a minute | 27 mL a minute | 12 mL |

The brain and the heart hold their own flow while the mean pressure is above 60 mmHg and lose it in proportion below that.
At rest this gives 95 to 97% oxygen in the blood, about 31 mmHg in the brain and about 25 mmHg in the heart muscle, which
are the values measured in people. Water seeps into the lungs above 18 mmHg in the lung veins, and then up to 45% of the
blood passes them unloaded: the threshold is published, the slope above it is assumed.

Consciousness goes when the brain falls below 20 mmHg, which here happens 4 to 10 s after the blood stops, matching what is
described in people. Breathing is ordered by the brain, so once the brain is starved it fades to nothing over 3 minutes.
The heart stops once its own muscle has been below 10 mmHg for 20 s.

## ECG line

Median beats from the STAFF III database (PhysioNet, Open Data Commons Attribution Licence): 12-lead ECGs recorded while a
balloon blocked one coronary artery during an angioplasty. From 27 inflations in 26 people, `scripts/build_ecg_shape.py`
takes the last minute of each inflation and the person's own calm recording, lines the beats up on the tall wave, and
writes the median resting beat and the median change each artery makes. Nothing of one person is kept.

| Artery | Lead that rises most | Lift 80 ms after the tall wave | People |
| --- | --- | --- | --- |
| Front (LAD) | V3 | +0.235 mV | 8 |
| Right (RCA) | III | +0.042 mV | 7 |
| Side (LCX) | II | +0.031 mV | 8 |
| Left main | aVR | +0.039 mV | 3 |

These are the patterns a doctor is taught: the front artery lifts the chest leads and dips lead III, the right artery lifts
the leads that look from below, the side artery barely shows itself, and the left main shows in aVR. None of it was chosen;
it came out of the recordings. The page draws whichever lead the shut artery moves most and says which it is. When each beat
comes is still calculated by the heart itself, and the line is flat once the heart has stopped.

## Letting time pass

Muscle dies over hours, and a page cannot run hours of a heart in a browser. "Let an hour pass" moves the clock and the
dying on at once and then runs the equations properly for 30 s. It is refused once the heart has stopped. Checked against
running every step for 10 minutes: the share pumped out, the pressure and the dead share all land in the same place.

## Check against our earlier model

Front artery shut, five patients, 120 s, nothing tuned: blood left after a beat within 4 mL; share pumped out 3 to 5 points
higher; upper pressure 1 mmHg lower to 7 higher in four and 12 lower in one; pulse 68 to 71 against a fixed 100. The earlier
model has no nerves. Per patient numbers are in the task report, not here.

## What it does not do

- It does not know when the rhythm breaks. Most sudden deaths in a heart attack come from that; the timing is partly chance,
  and no equation gives it for one person. A heart that holds on here does not mean a person would live.
- No right chamber weakness, no slow pulse from a shut right artery, no leaking valves, no small bypass arteries.
- No acid in the blood, so breathing answers only to a shortage of oxygen.
- Weak hearts often have tired nerve answers; these are an average healthy person's.
- The dying timetable is from dogs, and the ECG shapes are other people's. This is a heart with this condition, not a
  prediction for the patient whose scan is drawn.
