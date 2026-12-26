"""Reads MakeHuman data packs and writes the app's own asset packs (JSON header, then typed arrays)."""
import gzip
import json
import struct

import numpy as np

TYPES = {"Uint32Array": "<u4", "Uint16Array": "<u2", "Uint8Array": "u1", "Float32Array": "<f4", "Int16Array": "<i2", "Int8Array": "i1"}


def read_pack(path):
    raw = gzip.open(path).read()
    size = struct.unpack("<I", raw[4:8])[0]
    head = json.loads(raw[8:8 + size])
    start = 8 + size
    arrays = {
        a["name"]: np.frombuffer(raw, TYPES[a["type"]], a["length"], start + a["offset"]).copy()
        for a in head["arrays"]
    }
    return head["meta"], arrays


def write_pack(path, meta, arrays):
    names = {v: k for k, v in TYPES.items()}
    index, body = [], b""
    for name, a in arrays.items():
        a = np.ascontiguousarray(a)
        body += b"\0" * (-len(body) % 4)
        index.append({"name": name, "type": names[a.dtype.str if a.dtype.itemsize > 1 else a.dtype.str[1:]],
                      "offset": len(body), "length": int(a.size)})
        body += a.tobytes()
    head = json.dumps({"meta": meta, "arrays": index}, separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    path.write_bytes(b"CTP1" + struct.pack("<I", len(head)) + head + body)
