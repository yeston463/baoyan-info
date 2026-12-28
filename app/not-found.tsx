import Link from "next/link";

export default function NotFound() {
  return (
    <section className="page-section">
      <div className="login-gate-card">
        <p className="eyebrow">404 · 页面不存在</p>
        <h1>未找到该通知或页面</h1>
        <p>链接可能已变更，或当前演示样例中不包含该条目。</p>
        <div className="empty-actions">
          <Link href="/" className="primary-button">
            返回通知检索
          </Link>
          <Link href="/coverage" className="secondary-button">
            查看院校覆盖
          </Link>
        </div>
      </div>
    </section>
  );
}
