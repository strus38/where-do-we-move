"""Load the cached BIL tiles into one numpy mosaic + bilinear sampler (pixel-centre georeferencing)."""
import json, os
import numpy as np

class DEM:
    def __init__(self, cache):
        m = json.load(open(os.path.join(cache, "meta.json")))
        nx, ny = m["nx"], m["ny"]
        Z = np.empty((ny * m["nty"], nx * m["ntx"]), dtype=np.float32)
        for t in m["tiles"]:
            a = np.fromfile(os.path.join(cache, t["file"]), dtype="<f4").reshape(ny, nx)
            Z[t["ty"] * ny:(t["ty"] + 1) * ny, t["tx"] * nx:(t["tx"] + 1) * nx] = a
        self.nodata_count = int(((Z < -500) | ~np.isfinite(Z)).sum())
        Z[(Z < -500) | ~np.isfinite(Z)] = 0.0  # nodata (outside France) -> 0 m, cannot raise horizon
        self.Z = Z
        self.dlon = m["tw"] / nx
        self.dlat = m["th"] / ny
        self.lon0 = m["lon0"]   # west edge
        self.lat1 = m["lat1"]   # north edge
        self.H, self.W = Z.shape

    def sample(self, lon, lat):
        lon = np.asarray(lon, dtype=np.float64); lat = np.asarray(lat, dtype=np.float64)
        x = (lon - self.lon0) / self.dlon - 0.5
        y = (self.lat1 - lat) / self.dlat - 0.5
        x = np.clip(x, 0, self.W - 1.001); y = np.clip(y, 0, self.H - 1.001)
        x0 = np.floor(x).astype(np.int64); y0 = np.floor(y).astype(np.int64)
        fx = x - x0; fy = y - y0
        Z = self.Z
        return ((Z[y0, x0] * (1 - fx) + Z[y0, x0 + 1] * fx) * (1 - fy)
                + (Z[y0 + 1, x0] * (1 - fx) + Z[y0 + 1, x0 + 1] * fx) * fy)
