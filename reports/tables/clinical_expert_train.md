# M1 expert-mask clinical table

Patients: 100. Source: ['expert'].

## Class-wise summary

| group | metric | n | mean | SD | min | max |
|---|---|---|---|---|---|---|
| NOR | lv_edvi | 20 | 67.8 | 13.1 | 48.1 | 95.3 |
| NOR | lv_ef_pct | 20 | 60.3 | 5.1 | 51.5 | 72.9 |
| NOR | lvmi | 20 | 53.1 | 12.2 | 36.9 | 75.0 |
| NOR | rv_edvi | 20 | 79.6 | 17.5 | 51.7 | 111.4 |
| NOR | rv_ef_pct | 20 | 55.1 | 8.2 | 41.6 | 67.6 |
| MINF | lv_edvi | 20 | 92.4 | 25.7 | 57.0 | 162.5 |
| MINF | lv_ef_pct | 20 | 31.0 | 8.1 | 16.4 | 43.6 |
| MINF | lvmi | 20 | 65.8 | 10.1 | 49.1 | 90.1 |
| MINF | rv_edvi | 20 | 63.3 | 17.6 | 25.6 | 91.9 |
| MINF | rv_ef_pct | 20 | 55.5 | 10.5 | 39.1 | 72.6 |
| DCM | lv_edvi | 20 | 153.3 | 31.6 | 96.7 | 232.4 |
| DCM | lv_ef_pct | 20 | 18.4 | 6.7 | 10.5 | 30.9 |
| DCM | lvmi | 20 | 92.2 | 22.7 | 51.4 | 134.2 |
| DCM | rv_edvi | 20 | 94.2 | 33.5 | 51.4 | 156.9 |
| DCM | rv_ef_pct | 20 | 31.8 | 17.8 | 3.9 | 69.5 |
| HCM | lv_edvi | 20 | 67.2 | 17.6 | 29.1 | 99.6 |
| HCM | lv_ef_pct | 20 | 67.4 | 8.9 | 50.0 | 81.9 |
| HCM | lvmi | 20 | 92.1 | 28.4 | 49.7 | 149.6 |
| HCM | rv_edvi | 20 | 60.9 | 14.1 | 31.9 | 83.2 |
| HCM | rv_ef_pct | 20 | 59.8 | 11.2 | 40.2 | 85.9 |
| RV | lv_edvi | 20 | 60.2 | 18.5 | 30.7 | 98.9 |
| RV | lv_ef_pct | 20 | 54.7 | 6.1 | 42.6 | 62.8 |
| RV | lvmi | 20 | 43.4 | 12.2 | 25.7 | 66.3 |
| RV | rv_edvi | 20 | 111.9 | 25.6 | 49.7 | 149.6 |
| RV | rv_ef_pct | 20 | 31.4 | 15.1 | 1.9 | 60.4 |

## LV vs RV stroke volume (Bland-Altman)

n = 100, bias = -1.54 mL, SD = 25.39 mL, limits of agreement -51.31 to 48.22 mL, Pearson r = 0.556.

Outside the limits of agreement:

| pid | group | LV SV (mL) | RV SV (mL) | difference (mL) |
|---|---|---|---|---|
| patient013 | DCM | 82.8 | 33.5 | +49.3 |
| patient029 | HCM | 128.6 | 63.0 | +65.7 |
| patient090 | RV | 34.8 | 87.5 | -52.7 |
| patient093 | RV | 55.4 | 153.2 | -97.8 |
| patient098 | RV | 52.7 | 3.2 | +49.5 |

## AC-1 class sanity check

NOR (n = 20) expected LV EF > 50.0%: 0 exception(s).
DCM (n = 20) expected LV EF < 40.0%: 0 exception(s).
