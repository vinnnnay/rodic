"""Chainage and interval primitives.

Chainage is represented as an integer number of metres.  All intervals are
half-open: ``[start, end)``.  Keeping these functions pure makes the hard
parts of the workflow cheap to test and safe to reuse from the API, the
database checks and the reporting layer.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Sequence

Range = tuple[int, int]

_CHAINAGE_RE = re.compile(r"^\s*(\d+)\s*\+\s*(\d{1,3})\s*$")
_INT_RE = re.compile(r"^\s*(\d+)\s*$")


class ChainageError(ValueError):
    pass


def parse_chainage(value: str | int) -> int:
    """Parse ``12+300`` or ``12300`` into integer metres."""
    if isinstance(value, bool):
        raise ChainageError("Chainage must be a number or a string such as 12+300")
    if isinstance(value, int):
        if value < 0:
            raise ChainageError("Chainage cannot be negative")
        return value
    if not isinstance(value, str):
        raise ChainageError("Chainage must be a number or a string such as 12+300")
    match = _CHAINAGE_RE.match(value)
    if match:
        return int(match.group(1)) * 1000 + int(match.group(2))
    match = _INT_RE.match(value)
    if match:
        return int(match.group(1))
    raise ChainageError(f"Invalid chainage {value!r}; expected 12+300 or 12300")


def fmt(metres: int) -> str:
    """Format integer metres as ``12+300``."""
    if metres < 0:
        raise ChainageError("Chainage cannot be negative")
    return f"{metres // 1000}+{metres % 1000:03d}"


def normalize(ranges: Iterable[Sequence[int]]) -> list[Range]:
    """Sort and merge overlapping or adjacent half-open ranges."""
    cleaned: list[Range] = []
    for item in ranges:
        if len(item) != 2:
            raise ValueError("A range must have exactly two values")
        start, end = int(item[0]), int(item[1])
        if end < start:
            raise ValueError(f"Range start {start} is greater than end {end}")
        if start == end:
            continue
        cleaned.append((start, end))
    cleaned.sort()
    merged: list[Range] = []
    for start, end in cleaned:
        if not merged or start > merged[-1][1]:
            merged.append((start, end))
        else:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
    return merged


def total_length(ranges: Iterable[Sequence[int]]) -> int:
    """Length in metres, counting overlapping stretches only once."""
    return sum(end - start for start, end in normalize(ranges))


def overlaps(a: Iterable[Sequence[int]], b: Iterable[Sequence[int]]) -> bool:
    left = normalize(a)
    right = normalize(b)
    i = j = 0
    while i < len(left) and j < len(right):
        if left[i][1] <= right[j][0]:
            i += 1
        elif right[j][1] <= left[i][0]:
            j += 1
        else:
            return True
    return False


def intersect(a: Iterable[Sequence[int]], b: Iterable[Sequence[int]]) -> list[Range]:
    left = normalize(a)
    right = normalize(b)
    out: list[Range] = []
    i = j = 0
    while i < len(left) and j < len(right):
        start = max(left[i][0], right[j][0])
        end = min(left[i][1], right[j][1])
        if start < end:
            out.append((start, end))
        if left[i][1] < right[j][1]:
            i += 1
        elif right[j][1] < left[i][1]:
            j += 1
        else:
            i += 1
            j += 1
    return normalize(out)


def subtract(a: Iterable[Sequence[int]], b: Iterable[Sequence[int]]) -> list[Range]:
    """Return the parts of ``a`` not covered by ``b`` (the gaps)."""
    source = normalize(a)
    cut = normalize(b)
    out: list[Range] = []
    for start, end in source:
        cursor = start
        for cut_start, cut_end in cut:
            if cut_end <= cursor:
                continue
            if cut_start >= end:
                break
            if cut_start > cursor:
                out.append((cursor, min(cut_start, end)))
            cursor = max(cursor, cut_end)
            if cursor >= end:
                break
        if cursor < end:
            out.append((cursor, end))
    return out


def bounds(ranges: Iterable[Sequence[int]]) -> Range | None:
    merged = normalize(ranges)
    if not merged:
        return None
    return merged[0][0], merged[-1][1]


def boundary_points(*range_sets: Iterable[Sequence[int]]) -> list[int]:
    points: set[int] = set()
    for ranges in range_sets:
        for start, end in normalize(ranges):
            points.add(start)
            points.add(end)
    return sorted(points)


def is_subset(inner: Iterable[Sequence[int]], outer: Iterable[Sequence[int]]) -> bool:
    return not subtract(inner, outer)
