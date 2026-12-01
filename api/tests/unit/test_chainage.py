from __future__ import annotations

import pytest
from hypothesis import given, settings, strategies as st

from app.domain import chainage


def test_parse_and_format_chainage():
    assert chainage.parse_chainage("12+300") == 12300
    assert chainage.parse_chainage("12300") == 12300
    assert chainage.parse_chainage("0+000") == 0
    assert chainage.fmt(12300) == "12+300"
    assert chainage.fmt(500) == "0+500"


@pytest.mark.parametrize("bad", ["12+3000", "12+", "ten", "-1", "12.300"])
def test_parse_rejects_bad_values(bad):
    with pytest.raises(chainage.ChainageError):
        chainage.parse_chainage(bad)


def test_panel_gap():
    assert chainage.subtract([(10000, 11000)], [(10000, 10500), (10700, 11000)]) == [(10500, 10700)]


def test_adjacent_ranges_merge_and_do_not_overlap():
    assert chainage.normalize([(0, 500), (500, 1000)]) == [(0, 1000)]
    assert chainage.total_length([(0, 500), (500, 1000)]) == 1000
    assert not chainage.overlaps([(0, 500)], [(500, 1000)])


def test_overlap_is_counted_once():
    assert chainage.total_length([(0, 800), (400, 1200)]) == 1200


def test_subtract_returns_multiple_gaps():
    assert chainage.subtract([(0, 1000)], [(100, 200), (300, 400), (900, 1100)]) == [
        (0, 100),
        (200, 300),
        (400, 900),
    ]


def test_subset_validation():
    assert chainage.is_subset([(100, 200), (400, 500)], [(0, 1000)])
    assert not chainage.is_subset([(100, 200), (900, 1100)], [(0, 1000)])


@given(
    st.lists(
        st.tuples(st.integers(min_value=0, max_value=50_000), st.integers(min_value=0, max_value=50_000)),
        max_size=40,
    )
)
@settings(max_examples=200)
def test_property_normalized_length_never_exceeds_raw_sum(raw):
    ranges = [(min(a, b), max(a, b)) for a, b in raw if a != b]
    normalized = chainage.normalize(ranges)
    assert chainage.total_length(normalized) <= sum(end - start for start, end in ranges)
    assert normalized == chainage.normalize(normalized)


@given(
    st.tuples(st.integers(min_value=0, max_value=10_000), st.integers(min_value=0, max_value=10_000)),
    st.lists(
        st.tuples(st.integers(min_value=0, max_value=10_000), st.integers(min_value=0, max_value=10_000)),
        max_size=10,
    ),
)
@settings(max_examples=200)
def test_property_subtraction_is_disjoint_from_cut(a, raw_b):
    start, end = min(a), max(a)
    if start == end:
        return
    b = [(min(x, y), max(x, y)) for x, y in raw_b]
    gaps = chainage.subtract([(start, end)], b)
    assert not chainage.overlaps(gaps, b)
    assert chainage.total_length(gaps) + chainage.total_length(chainage.intersect([(start, end)], b)) == end - start
