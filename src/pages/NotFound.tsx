import { Link } from 'react-router-dom';
import { Logo } from '../components/ui';

export default function NotFound({ message }: { message?: string }) {
  return (
    <div className="min-h-dvh grid place-items-center p-6 text-center">
      <div>
        <div className="flex justify-center"><Logo /></div>
        <p className="font-display text-4xl font-black mt-6">Page not found</p>
        <p className="text-slate-500 mt-2">{message || 'This link does not exist or the restaurant is no longer on AirQR.'}</p>
        <Link to="/" className="btn-primary mt-6">Go home</Link>
      </div>
    </div>
  );
}
