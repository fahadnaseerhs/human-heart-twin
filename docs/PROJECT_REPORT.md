# Heart Twin: about and sources

This is the project report. The page shows the heart, the AI's answer and what happens to it; how it is all made, what is assumed and who to credit is written here. The text was moved from the page word for word on 2026-12-26.

Research use only. Not for diagnosis or exercise advice.

## Whose hearts these are

Each diagnosis on the page is shown on one real patient's heart from the ACDC dataset. The names are those of the dataset's five groups. In the text moved from the page, below, the same groups carry their earlier plain names.

- Normal heart: patient 061
- Dilated cardiomyopathy: patient 001
- Hypertrophic cardiomyopathy: patient 021
- Previous myocardial infarction: patient 041
- Abnormal right ventricle: patient 081

## Credits and licences

Non-commercial research only: some of these sources forbid commercial use.

- [ACDC cardiac MRI. Bernard et al., IEEE Transactions on Medical Imaging, 2018](https://creatis.insa-lyon.fr/Challenge/acdc/databases.html). The scans, expert outlines and recorded diagnoses. No licence is stated for the official download; a public mirror lists CC BY-NC-SA 4.0. We treat it as non-commercial.
- [Rodero et al., whole-heart CT meshes](https://zenodo.org/records/4590294). Example heart shape, changed. Licence: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- [Riebel et al., wiring network](https://zenodo.org/records/14699735). Electric wiring, changed. Licence: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- [Bransby and Paulsen, ImageCAS-X](https://zenodo.org/records/23894668). Heart arteries, changed. Licence: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- [Mongin, García Romero and Alvero Cruz (2021). Treadmill Maximal Exercise Tests from the Exercise Physiology and Human Performance Lab of the University of Malaga, version 1.0.1, PhysioNet, doi:10.13026/7ezk-j442](https://physionet.org/content/treadmill-exercise-cardioresp/1.0.1/). The healthy pulse and breathing model. Licence: [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). Non-commercial use only. The download's licence file says CC BY-NC-SA 4.0 and its web page says PhysioNet Contributor Review Health Data License 1.5.0; we follow the stricter of both. No rows of the data are shared.
- [OpenCRS](https://github.com/Sheng-Ya/OpenCRS). Tried as the exercise engine; no exercise value shown here comes from it. The published constants for the nerves in the live heart attack were read from its code. Licence: [MIT](https://opensource.org/license/mit).
- [Greenwald SD. MIT-BIH Malignant Ventricular Arrhythmia Database, PhysioNet](https://physionet.org/content/vfdb/1.0.0/). The rate, size and fading of the chaotic line, measured over its fibrillation episodes. Licence: [Open Data Commons Attribution 1.0](https://opendatacommons.org/licenses/by/1-0/). No rows of the data are shared.
- [Finitewave](https://github.com/finitewave/Finitewave). Tried for the chaotic rhythm; nothing shown here comes from it. Licence: [MIT](https://opensource.org/license/mit).
- [Quaternius, Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary.html). 3D body and movement. Licence: [CC0](https://creativecommons.org/publicdomain/zero/1.0/).
- [Inter typeface](https://github.com/rsms/inter). Page font. Licence: [OFL 1.1](https://openfontlicense.org/).
- [PTB-XL 1.0.3](https://physionet.org/content/ptb-xl/1.0.3/). Training and testing the separate ECG model whose score is shown. Licence: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- [CODE-15% (Ribeiro et al.)](https://zenodo.org/records/4916206). Pretraining tried for the ECG model; it gave no measurable gain. Open access on Zenodo; cite the authors.

## Exercise simulation (simulated)

Exercise simulation not available for this patient. No exercise value is shown for this patient: no pulse, breathing, blood flow or blood pressure during exercise.

## Healthy comparison (learned from athletes' treadmill tests)

Model: pulse: equation, linear in the features; breathing: equation, linear in the features.

Healthy model error: average miss per person, smaller is better

| Measured on | Pulse, beats a minute | Breathing, breaths a minute |
| --- | --- | --- |
| People used to choose the model | 10.599 | 5.403 |
| Unseen people (never used to build or choose it) | not run yet | not run yet |
| A simple averaged curve, same people as the first row | 11.546 | 5.345 |

Pulse, on the people used to choose the model: clearly better than the simple averaged curve.

Breathing, on the people used to choose the model: no better than the simple averaged curve, beyond chance.

Women and people over 45 are few in that data: of 111 people used to choose the model, women were 12 of 111 and people over 45 were 12 of 111. Read the healthy line with more care for them. Pulse error for women: 13.33. Pulse error over 45: 11.68.

The healthy line's rise time is assumed, not measured.

45 s for both signals: assumed, not learned. Speed climbs slowly and steadily in these tests, so a wide span of rise times fits almost equally well. 45 s is the value the project's plan set before any result. For pulse, 57.6 s (SD 23.6) was measured in 24 men stepping up and down between running speeds (Hunt, Fankhauser and Saengsuwan 2015, doi 10.1186/s12938-015-0112-7). No such source was checked for breathing.

Its "rest" is standing on the treadmill, not a resting pulse. The tests raise the speed every minute or so, so what the line does during a long run at one speed was not seen in the data.

## The live heart attack (simulated)

The heart attack part of the page is not a recording. While it is open, the browser itself solves equations in which time is a variable, a thousand steps for each second of the heart's life. Six amounts of blood change with what flows in and out: the two lower chambers, the arteries and the veins of the body, and the arteries and the veins of the lungs. When an artery is shut, its part of the wall stops squeezing, the pressure falls, the nerves notice, and the pulse, the squeeze and the vessels change. That changes the pressure again. Nothing after the start is typed in.

All equations and constants are in docs/LIVE_HEART.md, with their sources.

How much each artery's wall pumps is measured on the patient's own 3D heart. It was compared with our earlier, separate blood flow model for the front artery in five patients. The blood left in the heart after a beat was within 4 mL. The share pumped out was 3 to 5 percentage points higher here, and the pulse stayed near 70 while the earlier model had it fixed at 100. The upper pressure differed by up to 12 mmHg. No constant was changed to bring the two closer, and neither was checked against a real heart attack in these patients.

## Published formulas

Oxygen need from speed: the American College of Sports Medicine (ACSM) walking and running equations. Top pulse: Tanaka 2001 (208 − 0.7 × age), or MECKI 2022 when the ejection fraction is 40% or less.

## What is assumed

- Until someone types them, age is 55, resting pulse is 67 and sex is not given.
- When sex is not given, the healthy line is the average of the line for a woman and the line for a man.
- The healthy line is for a person of the patient's own height and weight.
- Without an exercise simulation the heart is shown at rest: the pumped volume is measured on the MRI, the pulse is the resting pulse on this page, and the pressure is set to 120/80. In a heart attack it moves to the computed attack values.
- Oxygen need changes smoothly from the walking formula at 6 km/h to the running formula at 8 km/h.
- The patient's pulse, blood values and breathing take about 45 s to rise and 60 s to recover; these times are typical values, because the treadmill tests raise the speed too gradually to show how quickly a body responds.
- The pulse starts from the typed resting pulse and its rise is stretched or squeezed to end at the simulated top, or stays flat if the typed pulse is already higher; this never makes the pulse fall as speed rises, but a dip in the simulation itself still shows.
- A typed resting pulse leaves the volume pumped per beat unchanged, because the MRI measured that volume, so blood flow changes with the pulse.
- Resting blood pressure is taken to be 120/80 mmHg; it was not measured in this patient.
- The peak pulse estimate assumes no anaemia, because no blood test is available.
- While the heart beats, the patient's pulse stays between 30 and 220 beats a minute and changes by at most 4.9 beats a minute each second.
- Above the hardest simulated effort, the last simulated values are held and nothing is guessed beyond them.
- The pulse during the heart attack was a fixed input to the circulation model, not something the model worked out.
- When the heart attack begins, the blood values move to their computed attack values in about 4 s.
- During a heart attack the person stops moving and both breathing rate and air breathed per minute go back to rest, because no simulation gives them.
- In the heart attack and the worst case, the healthy person keeps going at the last speed before it began.
- In the worst case the heart muscle goes 12 s without blood before the rhythm turns to chaos.
- In the worst case the patient slows evenly to a stop over those 12 s, and breathing follows the falling speed with its usual delay.
- From the moment the rhythm is chaotic, the heart pumps no blood, so pulse, blood flow and share pumped out are zero.
- Once the heart stops pumping, blood pressure falls towards 12 mmHg, with most of the fall in the first 5.2 s.
- In the chaos, breathing slows over about 5 s to 6 gasps a minute and stops 40 s after the chaos begins.
- The live heart attack starts from this heart's MRI volumes with a pulse of 67, a pressure of 120/80, 5 mmHg in the body's veins and 10 mmHg in the lung veins; only the volumes were measured.
- In the live heart attack a wall without blood loses 95% of its squeeze, and most of that within about 20 s; each artery is taken to feed the same standard wall areas in every heart.
- The live heart answers with the nerves of an average healthy person; a patient with a weak heart may answer less.
- Muscle with open arteries keeps its strength until the mean pressure that feeds it drops below 60 mmHg, and then weakens in proportion.
- Shutting the right artery weakens only the left chamber here; its effect on the right chamber and on the heart's own pacemaker is left out.
- The live pump is said to have failed after 10 s with a mean pressure below 30 mmHg. Whether the rhythm breaks into chaos is not calculated: that part is chance, and no equation gives it for one person.
- Breathing answers only to the oxygen in the blood; the acid that also drives it in a real heart attack is left out. A resting rate of 16 breaths a minute, 0.25 litres of air reaching the lungs in each breath and a ceiling of 45 breaths a minute are assumed, and breathing fades over 3 minutes once the brain is starved.
- The live ECG is not this patient's: the time of each beat is calculated, while the shape of the beat and what each shut artery does to it are median beats from 26 people whose artery was blocked by a balloon (STAFF III, PhysioNet). The lead shown is the one in which that artery moved the line most.
- The wall without blood carries no force of its own and gives way to the pressure inside the chamber within about 0.05 s; its stiffness is taken to be that of the living wall, which a scarred wall would not keep.
- How much muscle dies comes from dogs whose artery was tied off (Reimer 1977): nothing in the first 20 minutes, 38% at 40 minutes, 57% at 3 hours, 71% at 6 hours, 85% at a day, taken along a straight line against the logarithm of the time between those points. A person's own arteries and any second supply would change this.
- The brain holds its own blood flow until the mean pressure falls below 60 mmHg and then loses it in proportion; consciousness is taken to go when the oxygen pressure in the brain falls below 20 mmHg, which in this model happens 4 to 10 s after the blood stops, as the books describe.
- The heart is taken to stop beating once the oxygen pressure in its own muscle has been below 10 mmHg for 20 s. The threshold is assumed; what follows from it, death within minutes of losing all blood supply, matches what is seen.
- Water seeps into the lungs above 18 mmHg in the lung veins, a published threshold; how fast it then spoils the loading of oxygen, up to 45% of the blood passing unloaded at 40 mmHg, is assumed.
- The pulse cannot be driven past 220 less the person's age, with 60 years assumed when the age is not known.
- Letting an hour pass moves the clock and the dying on at once and then runs the equations properly for 30 s; it is used only while the heart is settled, and it lands where running every step lands.
- The pain of an attack pulls the nerves out of balance: of 74 people seen within half an hour of the onset, 68 had signs of it, too much vagus in 41 and too much adrenaline in 27 [Webb, Adgey and Pantridge, BMJ 1972]. Which one tends to follow the artery, the front wall bringing the adrenaline answer and the lower wall the vagal one. How hard each pulls is fitted to what is seen at the bedside, about 20 beats a minute and 20 mmHg either way, and not taken from a paper. It is assumed to come up over 20 seconds, hold for 10 minutes and fade over 15.
- Whether the rhythm breaks into chaos is not predicted here, because for one person it is chance. The page offers it as a possibility and shows the published chance so far: 3.7% of 9,720 people met it within two days, 3.1% within the first four hours [GISSI-2], and of the episodes that happen an earlier series of 301 people found 30% in the first hour and 47% in the first two. Those are people who reached a hospital alive, so the true early risk is higher. While the rhythm is broken the muscle quivers and pumps nothing. The chaotic line is drawn from measured numbers: the rate of the quiver, its size and how fast it fades were taken over 39 four-second windows of every fibrillation episode in six recordings of people in it (vfdb, PhysioNet), about 3.5 quivers a second and 2.2 mV from trough to peak, fading with a time constant near 96 s. The wandering of the rate inside its measured spread, and the two harmonics that make the quiver coarse, are drawn by us.
- The patient's 45 s rise time is assumed, not measured.
- The MRI is played at 67 beats a minute; the scan does not record the pulse.

## What in the heart picture is this patient's, and what is borrowed

- Lower chambers and left wall: This patient's MRI, outlined by our AI.
- How they move: The full and the squeezed shape are measured. The moments between follow the measured left volume.
- Tip and top of the lower chambers: Partly guessed: MRI slices are 5 to 10 mm apart.
- Upper chambers, valves, right wall (paler): Borrowed from an example heart (a healthy person's CT scan) and stretched to fit.
- Arteries: Borrowed from an example heart of another person. The MRI does not show them, so no narrowing is drawn.
- Electric signal and wires: Typical timing and paths from example hearts. This patient has no ECG.
- Blood in the chambers: Calculated from how the walls move, not measured.
- Blood in the heart's arteries: Drawn from typical flow, not measured.
- Ends of the big pipes: Drawn longer by us: the scan stops just above the heart.
- Blue blood: Real blood is never blue. The colour marks blood going to the lungs.

## How the heart is drawn

- Lower chambers and left wall (this patient): This patient's MRI, outlined by our AI. A healthy person's heart was reshaped to match it. Wall thickness is within 0.3 mm of the measured value on average.
- Tip and top of the lower chambers (drawn by choice): Partly guessed. The MRI slices are 5 to 10 mm apart.
- Coloured wall areas (this patient): Purple walls thicken too little, yellow walls are too thick. Both are measured on this patient's MRI.
- Squeezing (this patient): The full and the squeezed shape are measured, and so is the left volume between them, which times both sides. When this patient's exercise is simulated, the simulation says how far the heart moves between those two shapes.
- Pulse (simulated): The heart beats at the pulse shown on the page. Without an exercise simulation that is an assumed resting pulse, and a fixed 100 in a heart attack. A faster beat mostly shortens the rest between squeezes, as is typical.
- Upper chambers' squeeze (drawn by choice): Typical timing and size. Not measured.
- Label for the AI's answer (learned): Our AI chose what to point at. Any number in it is measured on this patient's MRI.
- Right wall, upper chambers, valves and big pipes (borrowed): Borrowed from a healthy person's CT scan and stretched to fit.
- Arteries on the heart (borrowed): Borrowed from another person's scan. This MRI does not show arteries.
- Blood in the chambers (simulated): Calculated from how the walls move. Each dot is a fixed share of the blood. A few dots are moved now and then to keep the amounts right. Swirls are missing, and blue only marks blood on its way to the lungs.
- Blood in the heart's arteries (drawn by choice): Typical speed, in step with the beat. Not measured.
- Ends of the big pipes (drawn by choice): Drawn longer by us. The scan stops just above the heart.
- Electric signal and wires (borrowed): Typical paths and timing. This patient has no ECG here.
- Heart after it stops (drawn by choice): Drawn relaxed at its full scan size. Its true size then is not calculated.
- Colours (drawn by choice): Chosen by us to tell the parts apart. An MRI has no colour.

### In the heart attack

- Lower chambers and left wall (this patient): This patient's MRI, outlined by our AI. A healthy person's heart was reshaped to match it. Wall thickness is within 0.3 mm of the measured value on average.
- Tip and top of the lower chambers (drawn by choice): Partly guessed. The MRI slices are 5 to 10 mm apart.
- Coloured wall areas (this patient): Purple walls thickened too little on this patient's MRI, before the attack.
- Squeezing (simulated): Calculated: the wall fed by the blocked artery almost stops moving. This patient's scan does not show this.
- Pulse (simulated): The heart beats at the pulse shown on the page. Without an exercise simulation that is an assumed resting pulse, and a fixed 100 in a heart attack. A faster beat mostly shortens the rest between squeezes, as is typical.
- Upper chambers' squeeze (drawn by choice): Typical timing and size. Not measured.
- Label for the AI's answer (learned): Our AI chose what to point at. Any number in it is measured on this patient's MRI.
- Right wall, upper chambers, valves and big pipes (borrowed): Borrowed from a healthy person's CT scan and stretched to fit.
- Arteries on the heart (borrowed): Borrowed from another person's scan. This MRI does not show arteries.
- Blocked artery and dark wall (simulated): A what-if. The dark area is the wall this artery usually feeds. It darkens as the calculated pumping falls.
- Blood in the chambers (simulated): Calculated from how the walls move. Each dot is a fixed share of the blood. A few dots are moved now and then to keep the amounts right. Swirls are missing, and blue only marks blood on its way to the lungs.
- Blood in the heart's arteries (drawn by choice): Typical speed, in step with the beat. Not measured.
- Ends of the big pipes (drawn by choice): Drawn longer by us. The scan stops just above the heart.
- Electric signal and wires (borrowed): Typical paths and timing. This patient has no ECG here.
- Heart after it stops (drawn by choice): Drawn relaxed at its full scan size. Its true size then is not calculated.
- Colours (drawn by choice): Chosen by us to tell the parts apart. An MRI has no colour.

## How the body is drawn

- Chest movement is drawn twice as deep as the air breathed.
- The chest stays still when the air in a breath is not known.
- Lines on the ground are 1 metre apart.
- Steps match the speed, using the average of people measured on treadmills: 76 walking and 54 running.
- The same body is drawn for every patient; it does not show their own build or sex.
- The heart light marks where a heart usually sits, not where this patient's heart was scanned.
- The body's colour warms from 40% of the estimated peak pulse to 100%.
- In the worst case the body dims over 4 seconds once the rhythm turns chaotic; the dimming is a drawing choice.

## The AI's full answer for each patient

### Normal heart: patient 061

The AI looked at measurements from the MRI and says

Healthy heart

normal · 97% chance

- Healthy heart normal: 97%
- Right side problem abnormal right ventricle: 2%
- Thick heart muscle hypertrophic cardiomyopathy: <1%
- Old heart attack previous infarction: <1%
- Weak, stretched heart dilated cardiomyopathy: <1%

Low-confidence flag: Not raised.

This patient was in part 1 of our five-way split (parts 0 to 4). The answer comes from a model that had not seen this patient. Model: logistic regression (a weighted sum of the measurements).

The doctors recorded: Healthy heart (normal). The AI agrees.

#### Main reasons

- Wall area that thickens least: 40.3%
- Average wall thickening in a beat: 64.4%
- Body size: 2.2 m²

#### Measured from the MRI, using the AI's outline

- Left ventricle (main pumping chamber), full (EDV): 138 mL
- Left ventricle, squeezed (ESV): 51 mL
- Left ejection fraction (share pumped out per beat): 63%
- Right ventricle (pumps to the lungs), full: 171 mL
- Right ventricle, squeezed: 82 mL
- Right ejection fraction: 52%
- Left ventricle muscle weight: 110 g

#### Known weak points

- Over 100 training-set patients, each scored by a model that had not trained on them, the AI named the disease correctly 89 times.
- This is a research result, not a medical diagnosis.

#### How good the AI is

- Outlining the heart: overlap with the experts' drawing (Dice score, 1 is identical), 100 patients the model had not trained on: 0.913 (this patient 0.910)
- Naming the disease, patients it had not trained on: 89 of 100
- Reading ECGs, a separate test (AUC: 0.5 is guessing, 1 is perfect). Extra pretraining gave no measurable gain. No ECG exists for this patient.: 0.914

### Dilated cardiomyopathy: patient 001

The AI looked at measurements from the MRI and says

Weak, stretched heart

dilated cardiomyopathy · 67% chance

- Weak, stretched heart dilated cardiomyopathy: 67%
- Old heart attack previous infarction: 33%
- Healthy heart normal: <1%
- Right side problem abnormal right ventricle: <1%
- Thick heart muscle hypertrophic cardiomyopathy: <1%

Low-confidence flag: Not raised. Still, it is not very sure. Look at the second answer too.

This patient was in part 4 of our five-way split (parts 0 to 4). The answer comes from a model that had not seen this patient. Model: logistic regression (a weighted sum of the measurements).

The doctors recorded: Weak, stretched heart (dilated cardiomyopathy). The AI agrees.

#### Main reasons

- Size of the full left chamber: 132.4 mL per m² of body
- Blood the left side pumps out: 23.1%
- Size of the squeezed left chamber: 101.9 mL per m² of body

#### Measured from the MRI, using the AI's outline

- Left ventricle (main pumping chamber), full (EDV): 292 mL
- Left ventricle, squeezed (ESV): 225 mL
- Left ejection fraction (share pumped out per beat): 23%
- Right ventricle (pumps to the lungs), full: 148 mL
- Right ventricle, squeezed: 78 mL
- Right ejection fraction: 47%
- Left ventricle muscle weight: 176 g

#### Known weak points

- Scan warning: the fullest moment was found in a different picture than the one the dataset names.
- Over 100 training-set patients, each scored by a model that had not trained on them, the AI named the disease correctly 89 times.
- This is a research result, not a medical diagnosis.

#### How good the AI is

- Outlining the heart: overlap with the experts' drawing (Dice score, 1 is identical), 100 patients the model had not trained on: 0.913 (this patient 0.923)
- Naming the disease, patients it had not trained on: 89 of 100
- Reading ECGs, a separate test (AUC: 0.5 is guessing, 1 is perfect). Extra pretraining gave no measurable gain. No ECG exists for this patient.: 0.914

### Hypertrophic cardiomyopathy: patient 021

The AI looked at measurements from the MRI and says

Thick heart muscle

hypertrophic cardiomyopathy · >99% chance

- Thick heart muscle hypertrophic cardiomyopathy: >99%
- Healthy heart normal: <1%
- Weak, stretched heart dilated cardiomyopathy: <1%
- Old heart attack previous infarction: <1%
- Right side problem abnormal right ventricle: <1%

Low-confidence flag: Not raised.

This patient was in part 3 of our five-way split (parts 0 to 4). The answer comes from a model that had not seen this patient. Model: logistic regression (a weighted sum of the measurements).

The doctors recorded: Thick heart muscle (hypertrophic cardiomyopathy). The AI agrees.

#### Main reasons

- Average wall thickness: 12.7 mm
- Thickest wall area: 18.5 mm
- Left muscle size against the left chamber: 1.5 to 1

#### Measured from the MRI, using the AI's outline

- Left ventricle (main pumping chamber), full (EDV): 171 mL
- Left ventricle, squeezed (ESV): 51 mL
- Left ejection fraction (share pumped out per beat): 70%
- Right ventricle (pumps to the lungs), full: 163 mL
- Right ventricle, squeezed: 50 mL
- Right ejection fraction: 69%
- Left ventricle muscle weight: 264 g

#### Known weak points

- Over 100 training-set patients, each scored by a model that had not trained on them, the AI named the disease correctly 89 times.
- This is a research result, not a medical diagnosis.

#### How good the AI is

- Outlining the heart: overlap with the experts' drawing (Dice score, 1 is identical), 100 patients the model had not trained on: 0.913 (this patient 0.894)
- Naming the disease, patients it had not trained on: 89 of 100
- Reading ECGs, a separate test (AUC: 0.5 is guessing, 1 is perfect). Extra pretraining gave no measurable gain. No ECG exists for this patient.: 0.914

### Previous myocardial infarction: patient 041

The AI looked at measurements from the MRI and says

Old heart attack

previous infarction · >99% chance

- Old heart attack previous infarction: >99%
- Right side problem abnormal right ventricle: <1%
- Healthy heart normal: <1%
- Weak, stretched heart dilated cardiomyopathy: <1%
- Thick heart muscle hypertrophic cardiomyopathy: <1%

Low-confidence flag: Not raised.

This patient was in part 2 of our five-way split (parts 0 to 4). The answer comes from a model that had not seen this patient. Model: logistic regression (a weighted sum of the measurements).

The doctors recorded: Old heart attack (previous infarction). The AI agrees.

#### Main reasons

- Wall area that thickens least: gets 45.6% thinner instead
- Average wall thickening in a beat: 23.1%
- Blood the left side pumps out: 27.1%

#### Measured from the MRI, using the AI's outline

- Left ventricle (main pumping chamber), full (EDV): 105 mL
- Left ventricle, squeezed (ESV): 77 mL
- Left ejection fraction (share pumped out per beat): 27%
- Right ventricle (pumps to the lungs), full: 87 mL
- Right ventricle, squeezed: 46 mL
- Right ejection fraction: 47%
- Left ventricle muscle weight: 90 g

#### Known weak points

- The left side pumps 28 mL per beat and the right 41 mL. In a real body they must match over time. This may be an outlining error or a leaking valve.
- Scan warning: the fullest moment was found in a different picture than the one the dataset names.
- Most of the weak areas are usually fed by the front artery (LAD). This MRI does not show arteries, so we cannot say if it is blocked.
- Over 100 training-set patients, each scored by a model that had not trained on them, the AI named the disease correctly 89 times.
- This is a research result, not a medical diagnosis.

#### How good the AI is

- Outlining the heart: overlap with the experts' drawing (Dice score, 1 is identical), 100 patients the model had not trained on: 0.913 (this patient 0.887)
- Naming the disease, patients it had not trained on: 89 of 100
- Reading ECGs, a separate test (AUC: 0.5 is guessing, 1 is perfect). Extra pretraining gave no measurable gain. No ECG exists for this patient.: 0.914

### Abnormal right ventricle: patient 081

The AI looked at measurements from the MRI and says

Right side problem

abnormal right ventricle · 89% chance

- Right side problem abnormal right ventricle: 89%
- Healthy heart normal: 7%
- Weak, stretched heart dilated cardiomyopathy: 3%
- Old heart attack previous infarction: 1%
- Thick heart muscle hypertrophic cardiomyopathy: <1%

Low-confidence flag: Not raised.

This patient was in part 1 of our five-way split (parts 0 to 4). The answer comes from a model that had not seen this patient. Model: logistic regression (a weighted sum of the measurements).

The doctors recorded: Right side problem (abnormal right ventricle). The AI agrees.

#### Main reasons

- Weight of the left muscle: 45.8 g per m² of body
- Size of the squeezed right chamber: 66.5 mL per m² of body
- Blood the right side pumps out: 29.6%

#### Measured from the MRI, using the AI's outline

- Left ventricle (main pumping chamber), full (EDV): 154 mL
- Left ventricle, squeezed (ESV): 77 mL
- Left ejection fraction (share pumped out per beat): 50%
- Right ventricle (pumps to the lungs), full: 175 mL
- Right ventricle, squeezed: 123 mL
- Right ejection fraction: 30%
- Left ventricle muscle weight: 85 g

#### Known weak points

- The left side pumps 77 mL per beat and the right 52 mL. In a real body they must match over time. This may be an outlining error or a leaking valve.
- Scan warning: the measured volume jumps between some pictures, so the beat was smoothed.
- Over 100 training-set patients, each scored by a model that had not trained on them, the AI named the disease correctly 89 times.
- This is a research result, not a medical diagnosis.

#### How good the AI is

- Outlining the heart: overlap with the experts' drawing (Dice score, 1 is identical), 100 patients the model had not trained on: 0.913 (this patient 0.920)
- Naming the disease, patients it had not trained on: 89 of 100
- Reading ECGs, a separate test (AUC: 0.5 is guessing, 1 is perfect). Extra pretraining gave no measurable gain. No ECG exists for this patient.: 0.914
