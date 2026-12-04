from __future__ import annotations

from app.config import Settings


def test_database_url_normalizes_postgres_schemes():
    assert (
        Settings(database_url="postgres://user:pass@host:5432/db").database_url
        == "postgresql+psycopg://user:pass@host:5432/db"
    )
    assert (
        Settings(database_url="postgresql://user:pass@host:5432/db?sslmode=require").database_url
        == "postgresql+psycopg://user:pass@host:5432/db?sslmode=require"
    )
    assert (
        Settings(database_url="postgresql+psycopg://user:pass@host:5432/db").database_url
        == "postgresql+psycopg://user:pass@host:5432/db"
    )


def test_cors_origin_list_trims_whitespace_and_trailing_slashes():
    settings = Settings(cors_origins=" https://app.vercel.app/ , http://localhost:3000/ ")
    assert settings.cors_origin_list == ["https://app.vercel.app", "http://localhost:3000"]
