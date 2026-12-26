"""Download the Overture Maps road segments around each course to work/<area>.parquet."""
import os
import pathlib
from concurrent.futures import ThreadPoolExecutor

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.fs as fs
import pyarrow.parquet as pq

RELEASE = "2026-12-16.0"
ROOT = f"overturemaps-us-west-2/release/{RELEASE}/theme=transportation/type=segment"
AREAS = {
    "lake-placid": (-74.05, 44.20, -73.60, 44.50),
    "mont-tremblant": (-74.90, 46.02, -74.35, 46.40),
}
COLUMNS = ["id", "geometry", "bbox", "names", "class", "subtype", "routes"]
WORK = pathlib.Path(__file__).parent / "work"

s3 = fs.S3FileSystem(
    anonymous=True, region="us-west-2",
    proxy_options=os.environ.get("HTTPS_PROXY"),
    tls_ca_file_path=os.environ.get("SSL_CERT_FILE", ""),
)


def matching_groups(path):
    """Row groups whose bounding-box statistics overlap an area."""
    meta = pq.ParquetFile(s3.open_input_file(path)).metadata
    names = [meta.schema.column(i).path for i in range(meta.num_columns)]
    cols = {k: names.index("bbox." + k) for k in ("xmin", "xmax", "ymin", "ymax")}
    for g in range(meta.num_row_groups):
        stats = {k: meta.row_group(g).column(i).statistics for k, i in cols.items()}
        for area, (x0, y0, x1, y1) in AREAS.items():
            if (stats["xmin"].min < x1 and stats["xmax"].max > x0
                    and stats["ymin"].min < y1 and stats["ymax"].max > y0):
                yield path, g, area


def read_group(hit):
    path, group, area = hit
    x0, y0, x1, y1 = AREAS[area]
    table = pq.ParquetFile(s3.open_input_file(path)).read_row_group(group, columns=COLUMNS)
    box = table["bbox"].combine_chunks()
    inside = pc.and_(
        pc.and_(pc.less(pc.struct_field(box, "xmin"), x1), pc.greater(pc.struct_field(box, "xmax"), x0)),
        pc.and_(pc.less(pc.struct_field(box, "ymin"), y1), pc.greater(pc.struct_field(box, "ymax"), y0)))
    return area, table.filter(inside)


if __name__ == "__main__":
    WORK.mkdir(exist_ok=True)
    files = [f.path for f in s3.get_file_info(fs.FileSelector(ROOT))]
    with ThreadPoolExecutor(16) as pool:
        hits = [h for found in pool.map(lambda p: list(matching_groups(p)), files) for h in found]
    with ThreadPoolExecutor(6) as pool:
        parts = list(pool.map(read_group, hits))
    for area in AREAS:
        table = pa.concat_tables([t for a, t in parts if a == area])
        pq.write_table(table, WORK / f"{area}.parquet")
        print(area, table.num_rows, "segments")
