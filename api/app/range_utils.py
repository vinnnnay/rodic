from __future__ import annotations

from collections.abc import Iterable

from psycopg.types.range import Range

from app.domain import chainage


def pg_range(start: int, end: int) -> Range:
    return Range(start, end, "[)")


def range_tuple(value: Range | tuple[int, int] | None) -> tuple[int, int] | None:
    if value is None:
        return None
    if isinstance(value, tuple):
        return value
    if value.isempty:
        return None
    lower = value.lower
    upper = value.upper
    if lower is None or upper is None:
        raise ValueError("Unbounded chainage ranges are not supported")
    return int(lower), int(upper)


def range_list(values: Iterable[Range | tuple[int, int]]) -> list[tuple[int, int]]:
    out: list[tuple[int, int]] = []
    for value in values:
        item = range_tuple(value)
        if item:
            out.append(item)
    return chainage.normalize(out)


def to_chainage_range(start: int, end: int) -> dict[str, object]:
    return {
        "start_m": start,
        "end_m": end,
        "from_ch": chainage.fmt(start),
        "to_ch": chainage.fmt(end),
        "length_m": end - start,
    }


def serialize_ranges(ranges: Iterable[tuple[int, int]]) -> list[dict[str, object]]:
    return [to_chainage_range(start, end) for start, end in ranges]
