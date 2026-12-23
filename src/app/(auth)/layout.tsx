import { ThemeToggle } from '@/components/theme/theme-controller';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative">
      {children}
      <div className="fixed right-4 top-4 z-[60]"><ThemeToggle /></div>
    </div>
  );
}
