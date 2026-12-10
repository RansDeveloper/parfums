import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import {
  isAdminEmail,
  LIMITS,
  sanitizeText,
  type UserProfile,
} from '../types';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  isAdmin: boolean;
  authLoading: boolean;
  authError: string | null;
  loginWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  updateShippingProfile: (input: {
    displayName: string;
    phone: string;
    defaultAddress: string;
  }) => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const syncedUidRef = useRef<string | null>(null);

  const syncUserProfileFromAuth = useCallback(async (firebaseUser: User) => {
    if (!firebaseUser.email || !firebaseUser.emailVerified) {
      return;
    }

    const userPath = `users/${firebaseUser.uid}`;
    const userRef = doc(db, 'users', firebaseUser.uid);
    const displayName =
      sanitizeText(
        (firebaseUser.displayName ?? '').trim() ||
          firebaseUser.email.split('@')[0] ||
          'Pengguna',
        LIMITS.MAX_NAME_LENGTH,
      ) || 'Pengguna';
    const photoURL = sanitizeText(firebaseUser.photoURL || '', 500);
    const providerId = sanitizeText(
      firebaseUser.providerData[0]?.providerId || 'google.com',
      64,
    );

    try {
      const snap = await getDoc(userRef);
      if (!snap.exists()) {
        const newProfile = {
          uid: firebaseUser.uid,
          email: firebaseUser.email,
          displayName,
          photoURL,
          providerId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          lastLoginAt: serverTimestamp(),
        };
        await setDoc(userRef, newProfile);
        setProfile({
          uid: firebaseUser.uid,
          email: firebaseUser.email,
          displayName,
          photoURL,
          providerId,
        });
      } else {
        const existingData = snap.data() as UserProfile;
        if (syncedUidRef.current !== firebaseUser.uid) {
          await updateDoc(userRef, {
            email: firebaseUser.email,
            displayName,
            photoURL,
            providerId,
            lastLoginAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        setProfile({
          ...existingData,
          uid: firebaseUser.uid,
          email: firebaseUser.email,
          displayName,
          photoURL,
          providerId,
        });
      }
      syncedUidRef.current = firebaseUser.uid;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, userPath);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);

      if (!firebaseUser) {
        syncedUidRef.current = null;
        setProfile(null);
        return;
      }

      void syncUserProfileFromAuth(firebaseUser).catch((err) => {
        console.error(err);
        setAuthError('Gagal menyinkronkan profil akun ke database.');
      });
    });

    return unsubscribe;
  }, [syncUserProfileFromAuth]);

  const loginWithGoogle = useCallback(async () => {
    setAuthError(null);
    setAuthLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code ?? '')
          : '';

      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setAuthError('Login dibatalkan karena jendela Google ditutup.');
      } else if (code === 'auth/popup-blocked') {
        setAuthError('Popup login diblokir browser. Izinkan popup untuk situs ini lalu coba lagi.');
      } else if (code === 'auth/unauthorized-domain') {
        const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';
        setAuthError(
          `Domain "${currentHost}" belum terdaftar di Authorized Domains Firebase Console (project: ${firebaseConfig.projectId}). Tambahkan "${currentHost}" di Authentication → Settings → Authorized domains.`,
        );
      } else {
        const message = error instanceof Error ? error.message : 'Login gagal.';
        setAuthError(message);
      }
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    setAuthError(null);
    setAuthLoading(true);
    try {
      await signOut(auth);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Logout gagal.';
      setAuthError(message);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const updateShippingProfile = useCallback(
    async (input: { displayName: string; phone: string; defaultAddress: string }) => {
      if (!user) return;
      const userPath = `users/${user.uid}`;
      const userRef = doc(db, 'users', user.uid);
      const cleanName = sanitizeText(
        input.displayName || user.displayName || user.email?.split('@')[0] || 'Pengguna',
        LIMITS.MAX_NAME_LENGTH,
      );
      const cleanPhone = sanitizeText(input.phone, LIMITS.MAX_PHONE_LENGTH);
      const cleanAddress = sanitizeText(input.defaultAddress, LIMITS.MAX_ADDRESS_LENGTH);

      try {
        await updateDoc(userRef, {
          displayName: cleanName,
          phone: cleanPhone,
          defaultAddress: cleanAddress,
          updatedAt: serverTimestamp(),
        });
        setProfile((prev) =>
          prev
            ? {
                ...prev,
                displayName: cleanName,
                phone: cleanPhone,
                defaultAddress: cleanAddress,
              }
            : null,
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, userPath);
      }
    },
    [user],
  );

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const isAdmin = Boolean(user && user.emailVerified && isAdminEmail(user.email));

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        authReady,
        isAdmin,
        authLoading,
        authError,
        loginWithGoogle,
        logout,
        updateShippingProfile,
        clearAuthError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
