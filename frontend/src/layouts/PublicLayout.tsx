import { Outlet } from 'react-router-dom';
import Navbar from '@/components/navigation/Navbar';

export default function PublicLayout() {
  return (
    <div className="flex min-h-screen flex-col bg-navy-950">
      <Navbar />
      <main className="flex-1">
        <Outlet />
      </main>
      <footer className="border-t border-navy-700/60 py-6 text-center text-xs text-slate-500">
        CrowdXray — behavioural pattern analysis for investment-group investigations. Findings are investigative indicators, not proof of fraud.
      </footer>
    </div>
  );
}
