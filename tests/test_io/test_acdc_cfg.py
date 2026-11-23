from hearttwin.io.acdc import parse_info_cfg, split_of


def test_parse_keeps_every_key(tmp_path):
    p = tmp_path / "Info.cfg"
    p.write_text("ED: 1\nES: 12\nGroup: DCM\nHeight: 184.0\nWeight: 95.0\nNbFrame: 30\nExtra: x\n")
    info = parse_info_cfg(p)
    assert info["Group"] == "DCM" and info["Extra"] == "x" and len(info) == 7


def test_split_from_id_range():
    assert split_of("patient001") == "train"
    assert split_of("patient100") == "train"
    assert split_of("patient101") == "test"
    assert split_of("patient150") == "test"
