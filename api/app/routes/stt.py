"""Speech-to-text tokens. The teacher's browser streams the microphone straight to Gemini Live
transcription (audio never passes through this API); here it only gets a short-lived token,
locked to the transcription model and to the lesson's vocabulary, so the real key stays here."""

from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, status
from google import genai
from google.genai import errors, types

from app.auth import CurrentUser, get_current_user
from app.config import Settings, get_settings
from app.deps import get_store
from app.routes.lessons import _owned_lesson
from app.schemas import SttTokenRequest, SttTokenResponse
from app.store import Store

router = APIRouter(prefix="/stt", tags=["stt"])

# A Live session lasts at most 10 minutes; the browser asks for a new token for each one.
TOKEN_MINUTES = 15
CONNECT_MINUTES = 1

TokenMaker = Callable[[str, list[str]], Awaitable[str]]


def get_token_maker(settings: Settings = Depends(get_settings)) -> TokenMaker:
    if not settings.gemini_api_key or not settings.stt_model:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "Transcrição pelo Gemini não configurada."
        )
    client = genai.Client(
        api_key=settings.gemini_api_key, http_options=types.HttpOptions(api_version="v1beta")
    )

    async def make(model: str, vocabulary: list[str]) -> str:
        now = datetime.now(UTC)
        token = await client.aio.auth_tokens.create(
            config=types.CreateAuthTokenConfig(
                uses=1,
                expire_time=now + timedelta(minutes=TOKEN_MINUTES),
                new_session_expire_time=now + timedelta(minutes=CONNECT_MINUTES),
                live_connect_constraints=types.LiveConnectConstraints(
                    model=model,
                    config=types.LiveConnectConfig(
                        response_modalities=[types.Modality.TEXT],
                        input_audio_transcription=types.AudioTranscriptionConfig(
                            language_codes=["pt-BR"],
                            custom_vocabulary=vocabulary or None,
                        ),
                    ),
                ),
            )
        )
        if not token.name:
            raise HTTPException(status.HTTP_502_BAD_GATEWAY, "O Gemini não devolveu o token.")
        return token.name

    return make


@router.post("/token", response_model=SttTokenResponse)
async def stt_token(
    body: SttTokenRequest,
    user: CurrentUser = Depends(get_current_user),
    store: Store = Depends(get_store),
    settings: Settings = Depends(get_settings),
    make: TokenMaker = Depends(get_token_maker),
) -> SttTokenResponse:
    """Only the lesson's teacher, and only while the lesson is not over."""
    lesson = await _owned_lesson(store, str(body.lesson_id), user)
    if lesson.get("status") == "encerrada":
        raise HTTPException(status.HTTP_409_CONFLICT, "A aula já foi encerrada.")
    vocabulary = list(dict.fromkeys(v.strip() for v in body.vocabulary if v.strip()))
    try:
        token = await make(settings.stt_model, vocabulary)
    except errors.APIError as exc:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY, f"O Gemini recusou o token (HTTP {exc.code})."
        ) from exc
    return SttTokenResponse(token=token, model=settings.stt_model)
