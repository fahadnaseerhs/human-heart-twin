import nibabel as nib
import numpy as np

from hearttwin.io.nifti import read_volume


def test_spacing_round_trip(tmp_path):
    arr = np.zeros((8, 9, 10), dtype=np.float32)  # X, Y, Z in nibabel order
    affine = np.diag([1.5, 1.5, 10.0, 1.0])
    img = nib.Nifti1Image(arr, affine)
    img.header.set_zooms((1.5, 1.5, 10.0))
    path = tmp_path / "vol.nii.gz"
    nib.save(img, path)

    vol = read_volume(path)
    assert vol.data.shape == (10, 9, 8)  # (Z, H, W)
    assert vol.spacing == (10.0, 1.5, 1.5)  # (dz, dy, dx)
    assert np.allclose(vol.affine, affine)


def test_4d_axis_order(tmp_path):
    arr = np.zeros((8, 9, 10, 4), dtype=np.float32)  # X, Y, Z, T
    img = nib.Nifti1Image(arr, np.eye(4))
    img.header.set_zooms((1.0, 1.0, 5.0, 1.0))
    path = tmp_path / "cine.nii.gz"
    nib.save(img, path)
    vol = read_volume(path)
    assert vol.data.shape == (4, 10, 9, 8)  # (T, Z, H, W)
    assert vol.spacing == (5.0, 1.0, 1.0)
