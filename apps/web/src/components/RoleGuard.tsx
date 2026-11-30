import { Navigate } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { useAuthStore } from '../stores/auth.store.js';

interface RoleGuardProps {
  children: React.ReactNode;
  role?: 'admin' | 'trader';
}

export function RoleGuard({ children, role }: RoleGuardProps): React.ReactNode {
  const { user, loading, initialized } = useAuthStore(
    useShallow((s) => ({ user: s.user, loading: s.loading, initialized: s.initialized })),
  );

  if (!initialized || loading) {
    return null;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (role && user.role !== role) {
    return <Navigate to="/terminal" replace />;
  }

  return <>{children}</>;
}
