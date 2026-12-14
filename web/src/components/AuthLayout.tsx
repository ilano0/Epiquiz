import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Logo } from "./Logo";
import { SkipLink } from "./SkipLink";

interface AuthLayoutProps {
  badge: string;
  tagline: string;
  switchText: string;
  switchLabel: string;
  switchTo: string;
  children: ReactNode;
}

export function AuthLayout({ badge, tagline, switchText, switchLabel, switchTo, children }: AuthLayoutProps) {
  return (
    <div className="shell">
      <SkipLink />
      <header className="topbar">
        <Logo />
        <div className="topbar-right">
          <Link to="/join" className="pill-link">
            Rejoindre une partie
          </Link>
          <Link to={switchTo} className="pill-link">
            {switchLabel}
          </Link>
        </div>
      </header>

      <main className="auth" id="contenu" tabIndex={-1}>
        <section className="hero">
          <span className="badge">{badge}</span>
          <h1 className="brand">
            Epi<span>Quiz</span>
          </h1>
          <p className="tagline">{tagline}</p>
        </section>

        <section className="card" aria-labelledby="card-title">
          {children}
          <p className="switch">
            {switchText} <Link to={switchTo}>{switchLabel}</Link>
          </p>
        </section>
      </main>

      <footer className="footer">
        <Logo size="sm" />
      </footer>
    </div>
  );
}
