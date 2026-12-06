# -----------------------------------------------------------------------------
# Name:        hyperspec.py (part of PyGMI)
#
# Author:      Patrick Cole
# E-Mail:      pcole@geoscience.org.za
#
# Copyright:   (c) 2021 Council for Geoscience
# Licence:     GPL-3.0
#
# This file is part of PyGMI
#
# PyGMI is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# PyGMI is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <http://www.gnu.org/licenses/>.
# -----------------------------------------------------------------------------
import numpy as np
from numpy.typing import NDArray
from scipy.spatial import ConvexHull
from scipy.interpolate import interp1d

def phull(y: NDArray) -> NDArray:
    """
    Calculate Continuum/hull.

    Based on: https://stackoverflow.com/questions/73382974/how-to-apply-continuum-removal-in-spectral-graph

    Parameters
    ----------
    y
        Sample to create a hull for.

    Returns
    -------
    ndarray
        Output hull.

    """
    x = np.arange(y.size, dtype=np.int64)
    points = np.transpose([x, y])

    augmented = np.concatenate(
        [points, [(x[0], np.min(y) - 1), (x[-1], np.min(y) - 1)]], axis=0
    )
    hull = ConvexHull(augmented)
    continuum_points = points[np.sort([v for v in hull.vertices if v < len(points)])]
    continuum_function = interp1d(*continuum_points.T)

    out = continuum_function(x)

    return out
