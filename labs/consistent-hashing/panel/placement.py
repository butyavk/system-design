"""Key placement shared by the panel and the flow model: the same 10,000 key hashes everywhere."""
from bisect import bisect_left
from hashlib import sha256


KEY_COUNT = 10_000
REQUEST_COUNT = 100_000


def position(key):
    return int.from_bytes(sha256(key.encode()).digest()[:8], "big")


KEYS = tuple(position(f"key:{index}") for index in range(KEY_COUNT))


def assignments(keys, nodes, algorithm, replicas):
    if algorithm == "modulo":
        return [nodes[key % len(nodes)] for key in keys]
    ring = sorted((position(f"node:{node}:{replica}"), node)
                  for node in nodes for replica in range(replicas))
    positions, owners = zip(*ring)
    return [owners[bisect_left(positions, key) % len(owners)] for key in keys]
