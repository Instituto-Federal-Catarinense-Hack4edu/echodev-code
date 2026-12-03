import pytest

from app.routes.stt import get_token_maker

TEACHER = {"Authorization": "Bearer teacher-token"}


@pytest.fixture
def made(app):
    calls: list[tuple[str, list[str]]] = []

    async def make(model: str, vocabulary: list[str]) -> str:
        calls.append((model, vocabulary))
        return "auth_tokens/abc"

    app.dependency_overrides[get_token_maker] = lambda: make
    return calls


def test_teacher_gets_a_token_locked_to_the_vocabulary(client, fake, made):
    lesson = fake.add_lesson("teacher")
    res = client.post(
        "/stt/token",
        headers=TEACHER,
        json={"lesson_id": lesson, "vocabulary": ["Kubernetes", " Kubernetes ", "", "Docker"]},
    )
    assert res.status_code == 200, res.text
    assert res.json() == {"token": "auth_tokens/abc", "model": "gemini-3.5-transcribe-live"}
    assert made == [("gemini-3.5-transcribe-live", ["Kubernetes", "Docker"])]


def test_only_the_lessons_teacher(client, fake, made):
    lesson = fake.add_lesson("other")
    res = client.post("/stt/token", headers=TEACHER, json={"lesson_id": lesson})
    assert res.status_code == 403
    assert made == []


def test_not_after_the_lesson_ended(client, fake, made):
    lesson = fake.add_lesson("teacher", status="encerrada")
    assert client.post("/stt/token", headers=TEACHER, json={"lesson_id": lesson}).status_code == 409


def test_requires_login_and_limits_the_vocabulary(client, fake, made):
    lesson = fake.add_lesson("teacher")
    assert client.post("/stt/token", json={"lesson_id": lesson}).status_code == 401
    too_long = {"lesson_id": lesson, "vocabulary": ["x" * 81]}
    assert client.post("/stt/token", headers=TEACHER, json=too_long).status_code == 422


def test_without_key_the_browser_falls_back(client, fake):
    lesson = fake.add_lesson("teacher")
    res = client.post("/stt/token", headers=TEACHER, json={"lesson_id": lesson})
    assert res.status_code == 503
