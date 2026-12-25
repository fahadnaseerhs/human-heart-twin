# Exercise twin and new front end: design

Date: 2026-12-25. Status: **waiting for the Owner's approval, together with the plan. Nothing is built.**
Research behind it: vault note `R03 - Next version - moving body, exercise prediction and front end`.

## What you will get

You open the page. It is black. One glowing body stands in the middle with its heart beating inside, and one short
sentence says what is happening. You set 8 km/h. The body starts to run, the chest breathes faster, and the pulse climbs
over the next minute. Two thin lines draw themselves below: a healthy adult and this patient. The patient's line stops
climbing early, because this heart has less to give.

You press "Worst case". The heart wall loses its blood, the rhythm breaks into chaos, the body stops, and the patient's
line falls away from the healthy one. You zoom in: body, then heart, then through the wall.

A doctor sees pulse, blood pressure, breathing, blood flow and share pumped out from the first second. Each number says
whether it is measured, learned, simulated or assumed. MRI, AI results and wall areas are one click away.

## Goals
- The body moves at the chosen speed. Pulse and breathing respond over time and recover afterwards.
- Healthy and patient lines for pulse, breathing and blood flow.
- A worst case computed by an electrical simulation, not the random flicker used today.
- A production app: typed code, tests, a real build. The feeling follows R03 section 2 and copies no mindcorpus asset, text or layout.

## Not goals
- No forecast of when a patient's heart will fail. No exercise clearance. No clinical use.
- No accounts, server or cloud hosting. No change to the MRI, segmentation or diagnosis models.
- The 50 ACDC test patients stay closed.

## Approaches
| Part | Picked | Not picked |
|---|---|---|
| App | **New React + Vite app in `web/`, old page kept** until the new one passes | Restyle (stays crowded); Next.js (server we do not need) |
| Heart in the new app | **Move today's heart renderer over nearly unchanged**, in its own canvas, and fade from body to heart | Rewrite its shaders in React: high risk, no visible gain |
| Exercise numbers | **Computed ahead in Python for a grid of work levels**; the browser blends between them and adds the time course | Live Python server: slower, harder to share |
| Engine | **OpenCRS if it passes the gate, else Pulse** | Building our own heart and lung model |
| Healthy line | **A small rise-and-recover equation learned from the Málaga tests** | A large network: hard to run in the page and to explain |

## Honest labels (exact words on the page)
| Tag | Used for |
|---|---|
| Measured | MRI volumes, share pumped out at rest |
| Learned | Healthy pulse and breathing: "learned from athletes' treadmill tests" |
| Simulated | Patient pulse, breathing, blood flow, blood pressure in exercise; the worst case |
| Assumed | Age, sex and resting pulse until someone types them; resting pressure 120/80 |

Always visible: "Research use only. Not for diagnosis or exercise advice."
Worst case, always visible: "A what-if. It does not predict when this heart would fail."

## Defaults, all editable on the page
Age 55, resting pulse 67, sex "not given" (the healthy line then averages both). Speed 0–14 km/h, flat ground.
