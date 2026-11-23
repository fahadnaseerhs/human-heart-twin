import random

import numpy as np

from hearttwin.utils import seed_everything


def test_seed_everything_is_repeatable():
    seed_everything(0)
    a = (random.random(), float(np.random.rand()))
    seed_everything(0)
    b = (random.random(), float(np.random.rand()))
    assert a == b
