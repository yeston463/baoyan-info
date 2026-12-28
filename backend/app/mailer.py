from __future__ import annotations

import smtplib
from dataclasses import dataclass
from email.message import EmailMessage
from typing import Protocol

from .config import Settings
from .security import hmac_sha256


@dataclass(frozen=True)
class MailSendResult:
    ok: bool
    provider_id: str | None = None
    error_code: str | None = None


class Mailer(Protocol):
    def send(
        self,
        *,
        to_email: str,
        subject: str,
        body_text: str,
        unsubscribe_url: str | None = None,
    ) -> MailSendResult: ...


def build_unsubscribe_token(secret: str, user_id: str) -> str:
    return hmac_sha256(secret, user_id, purpose="unsubscribe")


def build_unsubscribe_url(base_url: str, secret: str, user_id: str) -> str:
    token = build_unsubscribe_token(secret, user_id)
    return f"{base_url.rstrip('/')}/api/v1/unsubscribe?uid={user_id}&token={token}"


class SmtpMailer:
    """标准 SMTP 适配器（本地对接 Mailpit，线上通过 .env 切换服务商）。"""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def send(
        self,
        *,
        to_email: str,
        subject: str,
        body_text: str,
        unsubscribe_url: str | None = None,
    ) -> MailSendResult:
        msg = EmailMessage()
        msg["From"] = self._settings.email_from
        msg["To"] = to_email
        msg["Subject"] = subject
        content = body_text
        if unsubscribe_url:
            content = f"{body_text}\n\n退订邮件提醒：{unsubscribe_url}\n"
            msg["List-Unsubscribe"] = f"<{unsubscribe_url}>"
        msg.set_content(content)

        try:
            with smtplib.SMTP(
                self._settings.smtp_host,
                self._settings.smtp_port,
                timeout=10,
            ) as smtp:
                if self._settings.smtp_user and self._settings.smtp_password:
                    smtp.starttls()
                    smtp.login(self._settings.smtp_user, self._settings.smtp_password)
                smtp.send_message(msg)
            return MailSendResult(ok=True, provider_id=f"smtp:{self._settings.smtp_host}")
        except OSError:
            return MailSendResult(ok=False, error_code="smtp_connection_error")
        except smtplib.SMTPException:
            return MailSendResult(ok=False, error_code="smtp_send_error")


class MemoryMailer:
    """测试与离线演练用的内存适配器（不发送真实邮件）。"""

    def __init__(self, *, fail_next: bool = False) -> None:
        self.sent: list[dict[str, str | None]] = []
        self.fail_next = fail_next

    def send(
        self,
        *,
        to_email: str,
        subject: str,
        body_text: str,
        unsubscribe_url: str | None = None,
    ) -> MailSendResult:
        if self.fail_next:
            self.fail_next = False
            return MailSendResult(ok=False, error_code="simulated_smtp_failure")
        self.sent.append(
            {
                "to": to_email,
                "subject": subject,
                "body": body_text,
                "unsubscribe_url": unsubscribe_url,
            }
        )
        return MailSendResult(ok=True, provider_id=f"memory:{len(self.sent)}")
