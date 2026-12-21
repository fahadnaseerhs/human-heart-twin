# Why there are three configs and one recipe

`pretrain_code15.yaml`, `control_ptbxl.yaml` and `finetune_ptbxl.yaml` differ in
exactly the places the experiment is allowed to differ:

| block | pretrain | control | finetune |
|---|---|---|---|
| `run.kind` | pretrain | control | finetune |
| `run.target` | code6 | ptbxl5 | ptbxl5 |
| `init` | — | — | `encoder_checkpoint` |
| `train.epochs` | 15 (more data, fewer passes) | 30 | 30 |

**Every other value in `control_ptbxl.yaml` and `finetune_ptbxl.yaml` is
identical, and a test asserts it** (`tests/ecg/test_configs.py`). If the two
recipes drift, the measured difference stops being the pretraining effect and
the headline claim is void. The test is the guardrail; do not edit one file
without the other.
