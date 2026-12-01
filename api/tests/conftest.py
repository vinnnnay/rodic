from __future__ import annotations

import os
from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text

TEST_DATABASE_URL = os.getenv(
    "TEST_DATABASE_URL",
    "postgresql+psycopg://rfi:rfi@localhost:5432/rfi_test",
)
TEST_ADMIN_URL = os.getenv(
    "TEST_DATABASE_ADMIN_URL",
    "postgresql+psycopg://rfi:rfi@localhost:5432/postgres",
)

os.environ["DATABASE_URL"] = TEST_DATABASE_URL
os.environ["JWT_SECRET"] = "test-secret"
os.environ["ACCESS_TOKEN_MINUTES"] = "30"

from app.db import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from seed.seed import seed as run_seed  # noqa: E402

AUDIT_TRIGGER = """
CREATE OR REPLACE FUNCTION reject_audit_mutation() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'audit_log is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER audit_log_no_update_delete
    BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION reject_audit_mutation();
CREATE TRIGGER audit_log_no_truncate
    BEFORE TRUNCATE ON audit_log
    FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_mutation();
"""


@pytest.fixture(scope="session", autouse=True)
def create_test_database() -> Generator[None, None, None]:
    admin = create_engine(TEST_ADMIN_URL, isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        conn.execute(text("DROP DATABASE IF EXISTS rfi_test WITH (FORCE)"))
        conn.execute(text("CREATE DATABASE rfi_test"))
    admin.dispose()
    yield


@pytest.fixture()
def reset_db() -> Generator[None, None, None]:
    from app.db import engine as app_engine

    app_engine.dispose()
    with app_engine.begin() as conn:
        conn.execute(text("DROP SCHEMA IF EXISTS public CASCADE"))
        conn.execute(text("CREATE SCHEMA public"))
        conn.execute(text("CREATE EXTENSION IF NOT EXISTS btree_gist"))
    Base.metadata.create_all(bind=app_engine)
    with app_engine.begin() as conn:
        conn.execute(text(AUDIT_TRIGGER))
    yield


@pytest.fixture()
def db(reset_db):
    session = SessionLocal()
    try:
        yield session
    finally:
        session.rollback()
        session.close()


@pytest.fixture()
def client(reset_db) -> Generator[TestClient, None, None]:
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture()
def seeded(client) -> TestClient:
    run_seed()
    return client


@pytest.fixture()
def login(seeded):
    def _login(email: str, password: str) -> dict[str, str]:
        response = seeded.post("/auth/login", json={"email": email, "password": password})
        assert response.status_code == 200, response.text
        return {"Authorization": f"Bearer {response.json()['access_token']}"}

    return _login
