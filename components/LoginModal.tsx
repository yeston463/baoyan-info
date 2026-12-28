"use client";

import { useEffect, useRef, useState } from "react";
import { useUserStore } from "@/lib/user-store";

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_SEC = 60;

function generateCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function LoginModalForm({
  reason,
  onClose,
  onSuccess,
}: {
  reason: string | null;
  onClose: () => void;
  onSuccess: (email: string) => void;
}) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [inputCode, setInputCode] = useState("");
  const [issuedCode, setIssuedCode] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<number>(0);
  const [cooldown, setCooldown] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, [step]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const sendCode = () => {
    const trimmed = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError("请输入有效的电子邮箱地址。");
      return;
    }
    const nextCode = generateCode();
    setEmail(trimmed);
    setIssuedCode(nextCode);
    setExpiresAt(Date.now() + CODE_TTL_MS);
    setInputCode("");
    setCooldown(RESEND_COOLDOWN_SEC);
    setError(null);
    setStep("code");
  };

  const simulateExpired = () => {
    setExpiresAt(Date.now() - 1000);
    setError(null);
  };

  const verifyCode = () => {
    if (!issuedCode) {
      setError("请先获取验证码。");
      return;
    }
    if (Date.now() > expiresAt) {
      setError("验证码已过期，请重新发送或修改邮箱重试。");
      return;
    }
    if (inputCode.trim() !== issuedCode) {
      setError("验证码不正确，请核对后重试。");
      return;
    }
    onSuccess(email);
  };

  return (
    <div className="modal-backdrop modal-center" role="presentation" onClick={onClose}>
      <div
        className="login-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-dialog-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="panel-header">
          <div>
            <p className="eyebrow">邮箱验证码登录 · 本地演示</p>
            <h2 id="login-dialog-title">同步你的申请清单</h2>
          </div>
          <button type="button" className="close-button" onClick={onClose} aria-label="关闭登录弹窗">
            ×
          </button>
        </div>

        <div className="login-body">
          <p className="login-desc">
            {reason ?? "首次验证将自动创建演示账号。"}
          </p>
          <p className="login-notice-box">
            当前为本地演示模式：不会发送真实邮件，验证码直接展示在下方并仅保存在浏览器 localStorage。取消登录不会写入任何个人记录。
          </p>

          {step === "email" ? (
            <form
              className="login-form"
              onSubmit={(event) => {
                event.preventDefault();
                sendCode();
              }}
            >
              <label className="field-block">
                <span>电子邮箱</span>
                <input
                  ref={inputRef}
                  type="email"
                  autoComplete="email"
                  placeholder="student@example.edu.cn"
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setError(null);
                  }}
                />
                <small className="field-helper">验证码与邮件提醒订阅分离，默认不开启任何业务邮件。</small>
              </label>

              {error && (
                <p className="field-error" role="alert">
                  {error}
                </p>
              )}

              <div className="login-actions">
                <button type="button" className="secondary-button" onClick={onClose}>
                  取消
                </button>
                <button type="submit" className="primary-button">
                  获取验证码
                </button>
              </div>
            </form>
          ) : (
            <form
              className="login-form"
              onSubmit={(event) => {
                event.preventDefault();
                verifyCode();
              }}
            >
              <div className="demo-code-banner">
                <span>演示验证码（10 分钟内一次有效）</span>
                <strong>{issuedCode}</strong>
                <button type="button" className="text-button" onClick={simulateExpired}>
                  测试过期状态
                </button>
              </div>

              <label className="field-block">
                <span>
                  已发送至 {email}（
                  <button
                    type="button"
                    className="inline-link-btn"
                    onClick={() => {
                      setStep("email");
                      setError(null);
                    }}
                  >
                    修改邮箱
                  </button>
                  ）
                </span>
                <input
                  ref={inputRef}
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="输入 6 位验证码"
                  className="code-input"
                  value={inputCode}
                  onChange={(event) => {
                    setInputCode(event.target.value.replace(/\D/g, "").slice(0, 6));
                    setError(null);
                  }}
                />
              </label>

              {error && (
                <p className="field-error" role="alert">
                  {error}
                </p>
              )}

              <div className="login-resend-row">
                <button
                  type="button"
                  className="text-button"
                  disabled={cooldown > 0}
                  onClick={sendCode}
                >
                  {cooldown > 0 ? `${cooldown} 秒后可重发` : "重新发送验证码"}
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => issuedCode && setInputCode(issuedCode)}
                >
                  一键填入演示码
                </button>
              </div>

              <div className="login-actions">
                <button type="button" className="secondary-button" onClick={onClose}>
                  取消
                </button>
                <button type="submit" className="primary-button">
                  验证并登录
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export function LoginModal() {
  const { loginOpen, loginReason, closeLogin, completeLogin } = useUserStore();

  useEffect(() => {
    if (!loginOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeLogin();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [loginOpen, closeLogin]);

  if (!loginOpen) return null;

  return (
    <LoginModalForm
      reason={loginReason}
      onClose={closeLogin}
      onSuccess={completeLogin}
    />
  );
}
