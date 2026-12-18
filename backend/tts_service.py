"""Text-to-Speech service with multiple provider support.

This module provides a unified interface for text-to-speech generation
with automatic fallback between providers:
1. Edge TTS (primary - high quality, free)
2. gTTS (secondary - Google Translate TTS, free)
3. pyttsx3 (offline fallback - Windows system voices)
"""

from __future__ import annotations

import asyncio
import logging
import os
import subprocess
import sys
import tempfile
from abc import ABC, abstractmethod
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class TTSResult:
    """Result of TTS generation."""
    audio_path: Path
    duration_seconds: float
    provider: str
    voice: str


class TTSProvider(ABC):
    """Abstract base class for TTS providers."""

    @abstractmethod
    async def generate(
        self,
        text: str,
        voice: str,
        output_path: Path,
        language: str = "en",
    ) -> TTSResult:
        """Generate speech audio from text.
        
        Args:
            text: Text to convert to speech
            voice: Voice identifier (provider-specific)
            output_path: Path to save the audio file
            language: Language code (e.g., "en", "ta")
            
        Returns:
            TTSResult with audio path, duration, provider name, and voice used
            
        Raises:
            RuntimeError: If generation fails
        """
        pass

    @abstractmethod
    def is_available(self) -> bool:
        """Check if this provider is available."""
        pass

    @abstractmethod
    def get_supported_voices(self, language: str) -> list[str]:
        """Get list of supported voices for a language."""
        pass

    @property
    @abstractmethod
    def name(self) -> str:
        """Provider name for logging."""
        pass


class EdgeTTSProvider(TTSProvider):
    """Edge TTS provider using the native Python API."""

    # Voice mapping for different languages and genders
    VOICES = {
        "en": {
            "Male": "en-US-GuyNeural",
            "Female": "en-US-JennyNeural",
            "en-IN-Male": "en-IN-PrabhatNeural",
            "en-IN-Female": "en-IN-NeerjaNeural",
        },
        "ta": {
            "Male": "ta-IN-ValluvarNeural",
            "Female": "ta-IN-PallaviNeural",
        },
    }

    def __init__(self, timeout: int = 120, max_retries: int = 2):
        self.timeout = timeout
        self.max_retries = max_retries
        self._edge_tts = None

    def _import_edge_tts(self):
        """Lazy import edge_tts."""
        if self._edge_tts is None:
            import edge_tts
            self._edge_tts = edge_tts
        return self._edge_tts

    def is_available(self) -> bool:
        try:
            self._import_edge_tts()
            return True
        except ImportError:
            logger.warning("edge-tts not installed")
            return False

    def get_supported_voices(self, language: str) -> list[str]:
        return list(self.VOICES.get(language, {}).values())

    def _get_voice(self, language: str, gender: str) -> str:
        """Get the appropriate voice for language and gender."""
        lang_key = language.lower()[:2]  # "en" or "ta"
        voices = self.VOICES.get(lang_key, {})
        voice_key = f"{lang_key}-{gender}" if lang_key == "en" else gender
        return voices.get(voice_key, voices.get(gender, list(voices.values())[0]))

    @property
    def name(self) -> str:
        return "edge-tts"

    async def generate(
        self,
        text: str,
        voice: str,
        output_path: Path,
        language: str = "en",
    ) -> TTSResult:
        if not text or not text.strip():
            raise ValueError("Text cannot be empty")

        edge_tts = self._import_edge_tts()
        output_path.parent.mkdir(parents=True, exist_ok=True)

        # Map voice if it's a generic gender
        if voice in ("Male", "Female"):
            voice = self._get_voice(language, voice)

        last_error = None
        for attempt in range(self.max_retries + 1):
            try:
                communicate = edge_tts.Communicate(
                    text=text,
                    voice=voice,
                    rate="-5%",  # Slightly slower for teaching clarity
                )

                await asyncio.wait_for(
                    communicate.save(str(output_path)),
                    timeout=self.timeout,
                )

                if not output_path.exists() or output_path.stat().st_size == 0:
                    raise RuntimeError("edge-tts produced empty file")

                # Verify audio duration
                duration = await _get_audio_duration(output_path)
                if duration < 0.5:
                    raise RuntimeError("Generated audio is too short or silent")

                logger.info("Edge TTS generated audio: %s (%.2fs)", output_path, duration)
                return TTSResult(
                    audio_path=output_path,
                    duration_seconds=duration,
                    provider=self.name,
                    voice=voice,
                )

            except asyncio.TimeoutError:
                last_error = f"Edge TTS timed out after {self.timeout}s"
                logger.warning("Edge TTS timeout (attempt %d/%d)", attempt + 1, self.max_retries + 1)
            except Exception as exc:
                last_error = str(exc)
                logger.warning("Edge TTS failed (attempt %d/%d): %s", attempt + 1, self.max_retries + 1, exc)

            if attempt < self.max_retries:
                await asyncio.sleep(2 ** attempt)  # Exponential backoff

        raise RuntimeError(f"Edge TTS failed after {self.max_retries + 1} attempts: {last_error}")


class GTTSProvider(TTSProvider):
    """Google Text-to-Speech provider (gTTS)."""

    def __init__(self, timeout: int = 60, max_retries: int = 2):
        self.timeout = timeout
        self.max_retries = max_retries
        self._gtts = None

    def _import_gtts(self):
        """Lazy import gTTS."""
        if self._gtts is None:
            from gtts import gTTS
            self._gtts = gTTS
        return self._gtts

    def is_available(self) -> bool:
        try:
            self._import_gtts()
            return True
        except ImportError:
            logger.warning("gTTS not installed")
            return False

    def get_supported_voices(self, language: str) -> list[str]:
        # gTTS uses language codes, not specific voices
        return [language[:2].lower()]

    def _get_lang_code(self, language: str) -> str:
        """Map language name to gTTS language code."""
        lang_map = {
            "English": "en",
            "Tamil": "ta",
        }
        return lang_map.get(language, language[:2].lower())

    @property
    def name(self) -> str:
        return "gTTS"

    async def generate(
        self,
        text: str,
        voice: str,
        output_path: Path,
        language: str = "en",
    ) -> TTSResult:
        if not text or not text.strip():
            raise ValueError("Text cannot be empty")

        gTTS = self._import_gtts()
        output_path.parent.mkdir(parents=True, exist_ok=True)

        lang_code = self._get_lang_code(language)

        last_error = None
        for attempt in range(self.max_retries + 1):
            try:
                # gTTS is synchronous, run in thread pool
                def _generate():
                    tts = gTTS(text=text, lang=lang_code, slow=False)
                    tts.save(str(output_path))

                await asyncio.wait_for(
                    asyncio.to_thread(_generate),
                    timeout=self.timeout,
                )

                if not output_path.exists() or output_path.stat().st_size == 0:
                    raise RuntimeError("gTTS produced empty file")

                duration = await _get_audio_duration(output_path)
                if duration < 0.5:
                    raise RuntimeError("Generated audio is too short or silent")

                logger.info("gTTS generated audio: %s (%.2fs)", output_path, duration)
                return TTSResult(
                    audio_path=output_path,
                    duration_seconds=duration,
                    provider=self.name,
                    voice=lang_code,
                )

            except asyncio.TimeoutError:
                last_error = f"gTTS timed out after {self.timeout}s"
                logger.warning("gTTS timeout (attempt %d/%d)", attempt + 1, self.max_retries + 1)
            except Exception as exc:
                last_error = str(exc)
                logger.warning("gTTS failed (attempt %d/%d): %s", attempt + 1, self.max_retries + 1, exc)

            if attempt < self.max_retries:
                await asyncio.sleep(2 ** attempt)

        raise RuntimeError(f"gTTS failed after {self.max_retries + 1} attempts: {last_error}")


class Pyttsx3Provider(TTSProvider):
    """Offline TTS using pyttsx3 with Windows system voices."""

    def __init__(self, timeout: int = 60):
        self.timeout = timeout
        self._engine = None
        self._voices_cache = None

    def _get_engine(self):
        """Get or create pyttsx3 engine."""
        if self._engine is None:
            import pyttsx3
            self._engine = pyttsx3.init()
            self._engine.setProperty('rate', 170)  # Slightly slower for teaching
            self._engine.setProperty('volume', 1.0)
            # Cache voices
            self._voices_cache = self._engine.getProperty('voices')
        return self._engine

    def is_available(self) -> bool:
        try:
            import pyttsx3
            # Test if engine can initialize
            engine = pyttsx3.init()
            voices = engine.getProperty('voices')
            return len(voices) > 0
        except Exception as exc:
            logger.warning("pyttsx3 not available: %s", exc)
            return False

    def get_supported_voices(self, language: str) -> list[str]:
        """Get available system voices for a language."""
        try:
            engine = self._get_engine()
            voices = engine.getProperty('voices')
            lang_code = language[:2].lower()
            supported = []
            for voice in voices:
                # Check if voice supports the language
                voice_langs = getattr(voice, 'languages', [])
                if voice_langs and any(lang_code in str(v).lower() for v in voice_langs):
                    supported.append(voice.id)
                # Also check voice name/id for language hints
                elif lang_code in voice.id.lower() or lang_code in voice.name.lower():
                    supported.append(voice.id)
            return supported if supported else [v.id for v in voices[:2]]  # Return first 2 as fallback
        except Exception:
            return []

    @property
    def name(self) -> str:
        return "pyttsx3"

    async def generate(
        self,
        text: str,
        voice: str,
        output_path: Path,
        language: str = "en",
    ) -> TTSResult:
        if not text or not text.strip():
            raise ValueError("Text cannot be empty")

        output_path.parent.mkdir(parents=True, exist_ok=True)

        try:
            engine = self._get_engine()
            voices = engine.getProperty('voices')

            # Select voice based on language and gender preference
            selected_voice = None
            lang_code = language[:2].lower()
            gender = voice.lower() if voice in ("Male", "Female") else "male"

            # First, try to find a voice matching language and gender
            for v in voices:
                voice_langs = getattr(v, 'languages', [])
                voice_gender = getattr(v, 'gender', '').lower()
                voice_name = v.name.lower()
                voice_id = v.id.lower()

                lang_match = (
                    any(lang_code in str(lang).lower() for lang in voice_langs) or
                    lang_code in voice_name or
                    lang_code in voice_id
                )
                gender_match = gender in voice_gender or gender in voice_name

                if lang_match and gender_match:
                    selected_voice = v.id
                    break

            # Fallback: any voice matching language
            if not selected_voice:
                for v in voices:
                    voice_langs = getattr(v, 'languages', [])
                    voice_name = v.name.lower()
                    voice_id = v.id.lower()
                    if (any(lang_code in str(lang).lower() for lang in voice_langs) or
                        lang_code in voice_name or
                        lang_code in voice_id):
                        selected_voice = v.id
                        break

            # Final fallback: first available voice
            if not selected_voice and voices:
                selected_voice = voices[0].id

            if selected_voice:
                engine.setProperty('voice', selected_voice)

            # pyttsx3 is synchronous, run in thread pool
            def _generate():
                engine.save_to_file(text, str(output_path))
                engine.runAndWait()

            await asyncio.wait_for(
                asyncio.to_thread(_generate),
                timeout=self.timeout,
            )

            if not output_path.exists() or output_path.stat().st_size == 0:
                raise RuntimeError("pyttsx3 produced empty file")

            duration = await _get_audio_duration(output_path)
            if duration < 0.5:
                raise RuntimeError("Generated audio is too short or silent")

            logger.info("pyttsx3 generated audio: %s (%.2fs)", output_path, duration)
            return TTSResult(
                audio_path=output_path,
                duration_seconds=duration,
                provider=self.name,
                voice=selected_voice or "default",
            )

        except asyncio.TimeoutError:
            raise RuntimeError(f"pyttsx3 timed out after {self.timeout}s")
        except Exception as exc:
            logger.exception("pyttsx3 generation failed")
            raise RuntimeError(f"pyttsx3 failed: {exc}")


class TTSService:
    """Main TTS service with automatic provider fallback."""

    def __init__(
        self,
        provider_order: Optional[list[str]] = None,
        edge_tts_timeout: int = 120,
        edge_tts_max_retries: int = 2,
        gtts_timeout: int = 60,
        gtts_max_retries: int = 2,
        pyttsx3_timeout: int = 60,
    ):
        """Initialize TTS service with providers in priority order.
        
        Args:
            provider_order: List of provider names in priority order.
                           Default: ["edge_tts", "gtts", "pyttsx3"]
            edge_tts_timeout: Timeout for edge-tts in seconds
            edge_tts_max_retries: Max retries for edge-tts
            gtts_timeout: Timeout for gTTS in seconds
            gtts_max_retries: Max retries for gTTS
            pyttsx3_timeout: Timeout for pyttsx3 in seconds
        """
        self.provider_order = provider_order or ["edge_tts", "gtts", "pyttsx3"]
        self.providers = {
            "edge_tts": EdgeTTSProvider(timeout=edge_tts_timeout, max_retries=edge_tts_max_retries),
            "gtts": GTTSProvider(timeout=gtts_timeout, max_retries=gtts_max_retries),
            "pyttsx3": Pyttsx3Provider(timeout=pyttsx3_timeout),
        }
        # Filter to only available providers in order
        self.active_providers = [
            self.providers[name] for name in self.provider_order
            if name in self.providers and self.providers[name].is_available()
        ]
        if not self.active_providers:
            logger.warning("No TTS providers available!")
        else:
            logger.info("TTS providers initialized: %s", [p.name for p in self.active_providers])

    def _get_voice_for_provider(self, provider: TTSProvider, language: str, gender: str) -> str:
        """Get the appropriate voice identifier for a provider."""
        if provider.name == "edge_tts":
            return gender  # EdgeTTSProvider maps gender to voice internally
        elif provider.name == "gtts":
            return language[:2].lower()  # gTTS uses language code
        else:
            return gender  # pyttsx3 selects voice internally

    async def generate(
        self,
        text: str,
        language: str = "English",
        gender: str = "Male",
        output_path: Optional[Path] = None,
    ) -> TTSResult:
        """Generate speech with automatic provider fallback.
        
        Args:
            text: Text to convert to speech
            language: Language name ("English" or "Tamil")
            gender: Voice gender ("Male" or "Female")
            output_path: Optional output path (temp file created if not provided)
            
        Returns:
            TTSResult with audio path, duration, provider used, and voice
            
        Raises:
            RuntimeError: If all providers fail
        """
        if not text or not text.strip():
            raise ValueError("Text cannot be empty")

        if not self.active_providers:
            raise RuntimeError("No TTS providers available. Please install edge-tts, gTTS, or pyttsx3.")

        if output_path is None:
            temp_dir = Path(tempfile.gettempdir()) / "examforge_tts"
            temp_dir.mkdir(parents=True, exist_ok=True)
            output_path = temp_dir / f"tts_{os.urandom(8).hex()}.mp3"

        last_error = None
        for provider in self.active_providers:
            voice = self._get_voice_for_provider(provider, language, gender)
            try:
                logger.info("Attempting TTS with provider: %s, voice: %s", provider.name, voice)
                result = await provider.generate(text, voice, output_path, language)
                logger.info("TTS successful with provider: %s", provider.name)
                return result
            except Exception as exc:
                last_error = exc
                logger.warning("Provider %s failed: %s", provider.name, exc)
                # Clean up failed output file
                try:
                    if output_path.exists():
                        output_path.unlink()
                except Exception:
                    pass
                continue

        raise RuntimeError(f"All TTS providers failed. Last error: {last_error}")

    def get_available_providers(self) -> list[str]:
        """Get list of available provider names."""
        return [p.name for p in self.active_providers]


# Global TTS service instance (initialized lazily)
_tts_service: Optional[TTSService] = None


def get_tts_service() -> TTSService:
    """Get or create the global TTS service instance."""
    global _tts_service
    if _tts_service is None:
        from config import settings
        provider_order = [p.strip() for p in settings.tts_provider_order.split(",") if p.strip()]

        _tts_service = TTSService(
            provider_order=provider_order,
            edge_tts_timeout=settings.tts_timeout,
            edge_tts_max_retries=settings.tts_max_retries,
            gtts_timeout=settings.tts_timeout,
            gtts_max_retries=settings.tts_max_retries,
            pyttsx3_timeout=settings.tts_timeout,
        )
    return _tts_service


async def generate_speech(
    text: str,
    language: str = "English",
    gender: str = "Male",
    output_path: Optional[Path] = None,
) -> TTSResult:
    """Convenience function to generate speech using the global TTS service."""
    service = get_tts_service()
    return await service.generate(text, language, gender, output_path)


async def _get_audio_duration(audio_path: Path) -> float:
    """Get audio duration using FFprobe (Windows-compatible)."""
    import shlex

    # Find ffprobe
    ffprobe_exe = "ffprobe"
    try:
        import imageio_ffmpeg
        ffprobe_dir = Path(imageio_ffmpeg.get_ffmpeg_exe()).parent
        ffprobe_exe = str(ffprobe_dir / "ffprobe")
    except Exception:
        pass

    cmd = [
        ffprobe_exe, "-v", "error",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        str(audio_path),
    ]

    def _run_ffprobe():
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=30,
            shell=False,
        )
        return result

    try:
        result = await asyncio.to_thread(_run_ffprobe)
        if result.returncode != 0:
            error_msg = result.stderr.strip() if result.stderr else "Unknown error"
            logger.error("FFprobe failed (code %d): %s", result.returncode, error_msg)
            raise RuntimeError(f"FFprobe failed (exit code {result.returncode}): {error_msg}")
        return float(result.stdout.strip())
    except ValueError:
        return 0.0
    except subprocess.TimeoutExpired:
        raise RuntimeError("FFprobe timed out")
    except FileNotFoundError:
        logger.warning("ffprobe not found, cannot verify audio duration")
        return 0.0  # Allow if ffprobe not available
    except Exception as exc:
        logger.error("FFprobe error: %s", exc)
        raise RuntimeError(f"FFprobe error: {exc}")


# Backward compatibility function for video_generation_service
async def _run_edge_tts(text: str, voice: str, output_path: Path) -> None:
    """Backward compatible function using the new TTS service.
    
    This function maintains the same signature as the old implementation
    but uses the new multi-provider TTS service.
    """
    # Map old voice names to language/gender
    voice_map = {
        "en-US-GuyNeural": ("English", "Male"),
        "en-US-JennyNeural": ("English", "Female"),
        "en-IN-PrabhatNeural": ("English", "Male"),
        "en-IN-NeerjaNeural": ("English", "Female"),
        "ta-IN-ValluvarNeural": ("Tamil", "Male"),
        "ta-IN-PallaviNeural": ("Tamil", "Female"),
    }
    language, gender = voice_map.get(voice, ("English", "Male"))

    result = await generate_speech(text, language, gender, output_path)
    if not result.audio_path.exists() or result.audio_path.stat().st_size == 0:
        raise RuntimeError("TTS produced empty file")