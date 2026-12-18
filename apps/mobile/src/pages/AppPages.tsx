import { IonPage } from '@ionic/react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { GuestScreen } from '../features/auth/GuestScreen';
import { LoginScreen } from '../features/auth/LoginScreen';
import { RegisterScreen } from '../features/auth/RegisterScreen';
import { RequireAuth } from '../features/auth/RequireAuth';
import { safeRedirect, useAuth } from '../features/auth/authContext';
import { useToast } from '../components/feedback/toastContext';
import { LegalScreen } from '../features/legal/LegalScreen';
import type { LegalDoc } from '../features/legal/legalContent';
import { t } from '../i18n';
import {
  CartScreen,
  CategoriesScreen,
  CheckoutScreen,
  FavouritesScreen,
  HomeScreen,
  MenuScreen,
  OrderTrackingScreen,
  OrdersScreen,
  ProductDetailScreen,
  ProfileScreen,
} from '../features/screens';

/**
 * Routed pages. Each one is a thin `IonPage` wrapper around a screen from
 * `features/screens`: routing and navigation live here, the screens only
 * render and call back.
 *
 * Account pages wrap their screen in `RequireAuth`: the catalogue is public,
 * checkout, orders, tracking and profile are not.
 */

/** Login with a way back to `path` once signed in. */
const loginPath = (path: string) => `/login?redirect=${encodeURIComponent(path)}`;

/** Guest checkout (TASK-047) with a way back to `path` once the guest session exists. */
const guestPath = (path: string) => `/guest?redirect=${encodeURIComponent(path)}`;

/** Guest checkout is offered only on the way to checkout: orders or profile need an account. */
const isCheckoutPath = (path: string) => path === '/checkout' || path.startsWith('/checkout?');

export const HomePage = () => {
  const navigate = useNavigate();
  return (
    <IonPage>
      <HomeScreen
        onOpenCart={() => navigate('/cart')}
        onOpenMenu={() => navigate('/menu')}
        onSelectProduct={(productId) => navigate(`/menu/${productId}`)}
      />
    </IonPage>
  );
};

export const MenuPage = () => {
  const navigate = useNavigate();
  return (
    <IonPage>
      <MenuScreen
        onOpenCart={() => navigate('/cart')}
        onSelectProduct={(productId) => navigate(`/menu/${productId}`)}
      />
    </IonPage>
  );
};

export const CategoriesPage = () => {
  const navigate = useNavigate();
  return (
    <IonPage>
      <CategoriesScreen onBack={() => navigate(-1)} onSelect={() => navigate('/menu')} />
    </IonPage>
  );
};

export const ProductDetailPage = () => {
  const navigate = useNavigate();
  const { productId } = useParams();
  return (
    <IonPage>
      <ProductDetailScreen productId={productId} onBack={() => navigate(-1)} />
    </IonPage>
  );
};

export const CartPage = () => {
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  return (
    <IonPage>
      <CartScreen
        onBack={() => navigate(-1)}
        onCheckout={() => navigate('/checkout')}
        onOpenMenu={() => navigate('/menu')}
        onContinueAsGuest={isAuthenticated ? undefined : () => navigate(guestPath('/checkout'))}
      />
    </IonPage>
  );
};

export const CheckoutPage = () => {
  const navigate = useNavigate();
  return (
    <IonPage>
      <RequireAuth path="/checkout">
        <CheckoutScreen
          onBack={() => navigate(-1)}
          onOpenMenu={() => navigate('/menu')}
          onPlaceOrder={(orderId) => navigate(`/orders/${orderId}`, { replace: true })}
          onSignIn={() => navigate(loginPath('/checkout'))}
        />
      </RequireAuth>
    </IonPage>
  );
};

export const OrdersPage = () => {
  const navigate = useNavigate();
  return (
    <IonPage>
      <RequireAuth path="/orders">
        <OrdersScreen
          onBack={() => navigate('/home')}
          onTrack={(orderId) => navigate(`/orders/${orderId}`)}
          onOpenMenu={() => navigate('/menu')}
          onOpenCart={() => navigate('/cart')}
          onSignIn={() => navigate(loginPath('/orders'))}
        />
      </RequireAuth>
    </IonPage>
  );
};

export const OrderTrackingPage = () => {
  const navigate = useNavigate();
  const { orderId } = useParams();
  return (
    <IonPage>
      <RequireAuth path="/orders/:orderId">
        <OrderTrackingScreen
          orderId={orderId}
          onBack={() => navigate('/orders')}
          onOpenCart={() => navigate('/cart')}
          onSignIn={() => navigate(loginPath(`/orders/${orderId ?? ''}`))}
        />
      </RequireAuth>
    </IonPage>
  );
};

export const FavouritesPage = () => {
  const navigate = useNavigate();
  return (
    <IonPage>
      <FavouritesScreen onBack={() => navigate(-1)} onOpenMenu={() => navigate('/menu')} />
    </IonPage>
  );
};

export const ProfilePage = () => {
  const navigate = useNavigate();
  const { showToast } = useToast();
  return (
    <IonPage>
      <RequireAuth path="/profile">
        <ProfileScreen
          onBack={() => navigate('/home')}
          onOpenFavourites={() => navigate('/favourites')}
          onOpenOrders={() => navigate('/orders')}
          onSignIn={() => navigate(loginPath('/profile'))}
          onCreateAccount={() => navigate('/register?redirect=%2Fprofile')}
          onOpenPrivacy={() => navigate('/privacy')}
          onOpenTerms={() => navigate('/terms')}
          onOpenSupport={() => navigate('/support')}
          onSignedOut={() => navigate('/home', { replace: true })}
          onAccountDeleted={() => {
            showToast({ message: t('profile.delete.done'), tone: 'success' });
            navigate('/home', { replace: true });
          }}
        />
      </RequireAuth>
    </IonPage>
  );
};

/** Privacy policy, terms and support: public, and the URLs given to the stores. */
export const LegalPage = ({ doc }: { doc: LegalDoc }) => {
  const navigate = useNavigate();
  return (
    <IonPage>
      <LegalScreen
        doc={doc}
        /* Opened straight from the store link there is no page to go back to. */
        onBack={() =>
          (window.history.state as { idx?: number } | null)?.idx
            ? navigate(-1)
            : navigate('/home', { replace: true })
        }
      />
    </IonPage>
  );
};

/** `?redirect=` of the current URL, validated: only paths inside the app. */
const useRedirect = () => {
  const { search } = useLocation();
  return safeRedirect(new URLSearchParams(search).get('redirect'));
};

export const LoginPage = () => {
  const navigate = useNavigate();
  const redirect = useRedirect();
  return (
    <IonPage>
      <LoginScreen
        onBack={() => navigate('/home')}
        onSignedIn={() => navigate(redirect, { replace: true })}
        onOpenRegister={() =>
          navigate(`/register?redirect=${encodeURIComponent(redirect)}`, { replace: true })
        }
        onContinueAsGuest={
          isCheckoutPath(redirect)
            ? () => navigate(guestPath(redirect), { replace: true })
            : undefined
        }
      />
    </IonPage>
  );
};

export const GuestPage = () => {
  const navigate = useNavigate();
  const redirect = useRedirect();
  return (
    <IonPage>
      <GuestScreen
        onBack={() => navigate(-1)}
        onSignedIn={() => navigate(redirect, { replace: true })}
        onOpenLogin={() => navigate(loginPath(redirect), { replace: true })}
      />
    </IonPage>
  );
};

export const RegisterPage = () => {
  const navigate = useNavigate();
  const redirect = useRedirect();
  return (
    <IonPage>
      <RegisterScreen
        onBack={() => navigate('/home')}
        onSignedIn={() => navigate(redirect, { replace: true })}
        onOpenLogin={() => navigate(loginPath(redirect), { replace: true })}
        onOpenTerms={() => navigate('/terms')}
        onOpenPrivacy={() => navigate('/privacy')}
      />
    </IonPage>
  );
};
