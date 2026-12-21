"""M12 — the ECG diagnosis arm (C09).

The headline accuracy claim of the project lives here: a 1D convolutional
network pretrained on CODE-15% and fine-tuned on PTB-XL for five diagnostic
superclasses including myocardial infarction.

Heavy imports (torch, h5py, wfdb, scipy) are kept inside the submodules so that
`from hearttwin.ecg import spec` costs nothing.
"""

from hearttwin.ecg.spec import (  # noqa: F401
    CODE_LABELS,
    LEADS,
    LENGTH,
    PTBXL_SUPERCLASSES,
    SAMPLE_RATE,
)
