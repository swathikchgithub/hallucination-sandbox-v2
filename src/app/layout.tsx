import Link from 'next/link';
import './globals.css';

export const metadata = {
  title: 'Claude Code Eval Sandbox',
  description: 'Dynamic Agentic Trajectory & Noise Metrics Playground',
};

const NAV_LINKS = [
  { href: '/', label: 'Evaluate' },
  { href: '/fleet', label: 'Fleet' },
  { href: '/anomaly', label: 'Anomaly' },
  { href: '/regression', label: 'Regression' },
];

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <nav style={{
          backgroundColor: '#030712',
          borderBottom: '1px solid #1f2937',
          padding: '14px 24px',
          display: 'flex',
          gap: '20px',
          fontFamily: 'ui-monospace, system-ui, -apple-system, sans-serif',
          fontSize: '13px',
        }}>
          {NAV_LINKS.map((link) => (
            <Link key={link.href} href={link.href} style={{ color: '#9ca3af', textDecoration: 'none', fontWeight: 700, letterSpacing: '0.05em' }}>
              {link.label.toUpperCase()}
            </Link>
          ))}
        </nav>
        {children}
      </body>
    </html>
  );
}
