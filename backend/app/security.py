from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken


def hmac_sha256(secret: str, value: str, purpose: str = "generic") -> str:
    message = f"{purpose}:{value}".encode()
    return hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()


def constant_time_equal(left: str, right: str) -> bool:
    return hmac.compare_digest(left.encode(), right.encode())


def generate_login_code() -> str:
    return f"{secrets.randbelow(900_000) + 100_000:06d}"


def generate_session_token() -> str:
    return secrets.token_urlsafe(32)


def mask_email(email: str) -> str:
    normalized = email.strip().lower()
    if "@" not in normalized:
        return "***"
    local, domain = normalized.split("@", 1)
    prefix = local[:2] if len(local) > 2 else local[:1]
    return f"{prefix}***@{domain}"


@lru_cache(maxsize=8)
def _fernet_for_secret(secret: str) -> Fernet:
    digest = hashlib.sha256(f"baoyan-fernet:{secret}".encode()).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_text(secret: str, plaintext: str) -> str:
    if not plaintext:
        return ""
    return _fernet_for_secret(secret).encrypt(plaintext.encode()).decode()


def decrypt_text(secret: str, ciphertext: str) -> str:
    if not ciphertext:
        return ""
    try:
        return _fernet_for_secret(secret).decrypt(ciphertext.encode()).decode()
    except InvalidToken:
        return ""
