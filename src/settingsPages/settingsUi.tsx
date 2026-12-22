import { useId, type ReactNode } from 'react';
import { PageHeader, SectionFooter } from '../ui';

/**
 * Shared layout shell for Settings root and every Settings subpage.
 * Keeps max-width, horizontal alignment, header spacing and section rhythm identical across all
 * settings views (root, Account, Appearance, Study, AI power-up, Data, About).
 */
export function SettingsPage({
  title,
  backHref,
  backLabel,
  subtitle,
  className,
  children,
}: {
  title: string;
  backHref?: string;
  backLabel?: string;
  subtitle?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`section-stack settings-page${className ? ` ${className}` : ''}`}
    >
      <PageHeader
        title={title}
        backHref={backHref}
        backLabel={backLabel}
        subtitle={subtitle}
      />
      <div className="settings-sections">{children}</div>
    </div>
  );
}

/**
 * One grouped Settings section: optional section heading above the card(s) and optional
 * small footnote / error below. Reuses <Group> and <Row> from src/ui.tsx inside.
 */
export function SettingsSection({
  title,
  ariaLabel,
  footer,
  error,
  className,
  children,
}: {
  title?: string;
  ariaLabel?: string;
  footer?: ReactNode;
  error?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section
      className={`settings-section${className ? ` ${className}` : ''}`}
      aria-labelledby={title ? headingId : undefined}
      aria-label={!title ? ariaLabel : undefined}
    >
      {title && (
        <h2 id={headingId} className="section-title settings-section-title">
          {title}
        </h2>
      )}
      {children}
      {error ? (
        <SectionFooter className="section-footer-error">
          <span role="alert">{error}</span>
        </SectionFooter>
      ) : (
        footer && <SectionFooter>{footer}</SectionFooter>
      )}
    </section>
  );
}

export type SettingsStatusTone = 'ok' | 'warn' | 'error' | 'muted';

/**
 * Aligned status label with a leading 8px dot, designed for the right-hand value slot of a <Row>.
 */
export function SettingsStatus({
  tone = 'muted',
  role,
  children,
}: {
  tone?: SettingsStatusTone;
  role?: 'status';
  children: ReactNode;
}) {
  return (
    <span role={role} className={`settings-status settings-status-${tone}`}>
      <span className="settings-status-dot" aria-hidden="true" />
      <span>{children}</span>
    </span>
  );
}
