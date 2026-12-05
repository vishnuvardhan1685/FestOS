import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, Route, Routes, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth/AuthContext.jsx';
import { apiRequest } from './auth/api.js';
import './styles.css';
import './auth/auth.css';

function Header() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  async function signOut() {
    try {
      await logout();
      navigate('/');
    } catch {
      navigate('/login');
    }
  }
  return (
    <header className="auth-topbar">
      <Link className="brand" to="/"><span className="brand-mark">F</span> festos</Link>
      <nav aria-label="Account navigation">
        {user ? <>
          <Link to="/profile">My profile</Link>
          {user.role === 'ADMIN' && <Link to="/admin">Admin</Link>}
          <button className="nav-button" onClick={signOut}>Sign out</button>
        </> : <>
          <Link to="/login">Sign in</Link>
          <Link className="nav-join" to="/register">Join FestOS <span aria-hidden="true">↗</span></Link>
        </>}
      </nav>
    </header>
  );
}

function Notice({ children, kind = 'success' }) {
  return children ? <p className={`auth-notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>{children}</p> : null;
}

function Field({ label, type = 'text', name, autoComplete, required = true, minLength, maxLength, defaultValue }) {
  return <label className="auth-field">
    <span>{label}</span>
    <input name={name} type={type} autoComplete={autoComplete} required={required} minLength={minLength} maxLength={maxLength} defaultValue={defaultValue} />
  </label>;
}

function AuthCard({ eyebrow, title, description, children, footer }) {
  return <main className="auth-page">
    <section className="auth-card">
      <p className="eyebrow"><span className="eyebrow-line" /> {eyebrow}</p>
      <h1>{title}</h1>
      <p className="auth-description">{description}</p>
      {children}
      <div className="auth-footer">{footer}</div>
    </section>
  </main>;
}

function LandingPage() {
  return <main className="page-shell">
    <section className="hero" id="home">
      <div className="hero-copy">
        <p className="eyebrow"><span className="eyebrow-line" /> YOUR CAMPUS, IN SESSION</p>
        <h1>Make room<br />for <em>what’s next.</em></h1>
        <p className="hero-description">The good ideas, the big stages, the last-minute plans. Find your next campus event and save your place.</p>
        <Link className="primary-button" to="/register">Join the campus community <span aria-hidden="true">↗</span></Link>
        <div className="hero-note"><span className="note-icon">✳</span><span>Made for the moments<br />that bring us together.</span></div>
      </div>
      <div className="hero-art" aria-label="Illustration of a lively campus gathering" role="img">
        <div className="sun-disc" />
        <div className="poster poster-back"><span>IDEAS<br />IN MOTION</span><small>OPEN AIR / 06</small></div>
        <div className="poster poster-front"><small>FRIDAY / 4 PM</small><strong>THE<br />CAMPUS<br /><i>FEST</i></strong><span className="poster-stamp">COME<br />AS YOU<br />ARE ↗</span></div>
        <div className="plant plant-left"><i /><i /><i /><b /></div>
        <div className="plant plant-right"><i /><i /><i /><b /></div>
        <div className="art-caption"><span>01 / THE QUAD</span><span>GOOD THINGS HAPPEN HERE</span></div>
        <div className="spark spark-one">✳</div><div className="spark spark-two">✳</div>
      </div>
    </section>
    <section className="discover">
      <div><p className="eyebrow muted">A LITTLE SOMETHING FOR EVERYONE</p><h2>Your campus is <em>calling.</em></h2></div>
      <div className="discover-right"><p>Talks, performances, workshops and everything in between. The next good thing starts here.</p><Link className="text-link" to="/login">Sign in to FestOS <span aria-hidden="true">→</span></Link></div>
    </section>
    <footer><span>FESTOS <span className="footer-star">✳</span> IIIT SRI CITY</span><span>THE CAMPUS IS YOURS.</span></footer>
  </main>;
}

function RegisterPage() {
  const [error, setError] = useState('');
  const [delivery, setDelivery] = useState('');
  const [registeredEmail, setRegisteredEmail] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      const email = String(form.get('email'));
      const result = await apiRequest('/auth/register', {
        method: 'POST',
        body: {
          name: form.get('name'),
          email,
          password: form.get('password'),
          collegeName: form.get('collegeName'),
        },
      });
      setRegisteredEmail(email);
      setDelivery(result.delivery);
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  }
  return <AuthCard eyebrow="YOUR NEXT CHAPTER" title={delivery ? 'Check your inbox.' : 'Come on in.'} description={delivery ? 'Your account is ready. Verify your email before signing in.' : 'Create an account to find your place in the campus community.'} footer={<>Already have an account? <Link to="/login">Sign in</Link></>}>
    {delivery ? <>
      <Notice>{delivery === 'development_mailbox' ? 'A local development email is ready to view.' : 'Verification instructions have been sent.'}</Notice>
      {delivery === 'development_mailbox' && <Link className="primary-button form-button" to={`/dev-mailbox?email=${encodeURIComponent(registeredEmail)}`}>Open local inbox <span aria-hidden="true">↗</span></Link>}
      <Link className="text-link" to="/login">Continue to sign in →</Link>
    </> : <form className="auth-form" onSubmit={submit}>
      <Notice kind="error">{error}</Notice>
      <Field label="Full name" name="name" autoComplete="name" minLength={2} maxLength={120} />
      <Field label="Email address" name="email" type="email" autoComplete="email" maxLength={320} />
      <Field label="College or institution" name="collegeName" autoComplete="organization" minLength={2} maxLength={160} />
      <Field label="Password" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} />
      <p className="field-hint">Use at least 12 characters. Internal student status is assigned only after verifying an @iiits.in address.</p>
      <button className="primary-button form-button" type="submit" disabled={busy}>{busy ? 'Creating account…' : 'Create account'} <span aria-hidden="true">↗</span></button>
    </form>}
  </AuthCard>;
}

function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      await login(String(form.get('email')), String(form.get('password')));
      navigate('/profile');
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  }
  return <AuthCard eyebrow="GOOD TO SEE YOU" title="Welcome back." description="Sign in with your verified email to continue." footer={<>New to FestOS? <Link to="/register">Create an account</Link></>}>
    <form className="auth-form" onSubmit={submit}>
      <Notice kind="error">{error}</Notice>
      <Field label="Email address" name="email" type="email" autoComplete="email" />
      <Field label="Password" name="password" type="password" autoComplete="current-password" />
      <div className="form-inline-link"><Link to="/forgot-password">Forgot password?</Link></div>
      <button className="primary-button form-button" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'} <span aria-hidden="true">↗</span></button>
    </form>
  </AuthCard>;
}

function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const [message, setMessage] = useState('Verifying your email…');
  const [error, setError] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!token) { setError(true); setMessage('This verification link is missing its token.'); return; }
    apiRequest('/auth/verify-email', { method: 'POST', body: { token } })
      .then(() => setMessage('Your email is verified. You can sign in now.'))
      .catch((requestError) => { setError(true); setMessage(requestError.message); });
  }, [token]);
  return <AuthCard eyebrow="ONE QUICK CHECK" title={error ? 'Link needs attention.' : 'Almost there.'} description={message} footer={<Link to="/login">Go to sign in</Link>}>
    <Notice kind={error ? 'error' : 'success'}>{message}</Notice>
    {error && <Link className="text-link" to="/resend-verification">Send another verification email →</Link>}
  </AuthCard>;
}

function ResendVerificationPage() {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    setMessage(''); setError('');
    const email = new FormData(event.currentTarget).get('email');
    try {
      const result = await apiRequest('/auth/resend-verification', { method: 'POST', body: { email } });
      setMessage(result.message);
    } catch (requestError) { setError(requestError.message); }
  }
  return <AuthCard eyebrow="EMAIL VERIFICATION" title="Try a fresh link." description="Enter the email address used for your account." footer={<Link to="/login">Back to sign in</Link>}>
    <form className="auth-form" onSubmit={submit}><Notice kind="error">{error}</Notice><Notice>{message}</Notice><Field label="Email address" name="email" type="email" autoComplete="email" /><button className="primary-button form-button" type="submit">Send verification email <span aria-hidden="true">↗</span></button></form>
  </AuthCard>;
}

function ForgotPasswordPage() {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault(); setMessage(''); setError('');
    const email = new FormData(event.currentTarget).get('email');
    try {
      const result = await apiRequest('/auth/forgot-password', { method: 'POST', body: { email } });
      setMessage(result.message);
    } catch (requestError) { setError(requestError.message); }
  }
  return <AuthCard eyebrow="ACCOUNT RECOVERY" title="Let’s get you back." description="Enter your account email. If it matches an active verified account, we’ll send a reset link." footer={<Link to="/login">Back to sign in</Link>}>
    <form className="auth-form" onSubmit={submit}><Notice kind="error">{error}</Notice><Notice>{message}</Notice><Field label="Email address" name="email" type="email" autoComplete="email" /><button className="primary-button form-button" type="submit">Send reset link <span aria-hidden="true">↗</span></button></form>
  </AuthCard>;
}

function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault(); setError(''); setBusy(true);
    const password = new FormData(event.currentTarget).get('password');
    try {
      await apiRequest('/auth/reset-password', { method: 'POST', body: { token, password } });
      navigate('/login', { state: { notice: 'Password updated. Sign in with your new password.' } });
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  }
  return <AuthCard eyebrow="ACCOUNT RECOVERY" title="Choose a new password." description="Reset links expire after one hour and can only be used once." footer={<Link to="/login">Back to sign in</Link>}>
    {!token ? <Notice kind="error">This password reset link is missing its token.</Notice> : <form className="auth-form" onSubmit={submit}><Notice kind="error">{error}</Notice><Field label="New password" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} /><button className="primary-button form-button" type="submit" disabled={busy}>{busy ? 'Updating…' : 'Update password'} <span aria-hidden="true">↗</span></button></form>}
  </AuthCard>;
}

function ProtectedRoute({ children, admin = false }) {
  const { user, loading } = useAuth();
  if (loading) return <main className="auth-page"><p className="auth-loading">Checking your session…</p></main>;
  if (!user) return <Navigate to="/login" replace />;
  if (admin && user.role !== 'ADMIN') return <Navigate to="/profile" replace />;
  return children;
}

function ProfilePage() {
  const { user, updateProfile } = useAuth();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault(); setMessage(''); setError(''); setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      await updateProfile({ name: form.get('name'), collegeName: form.get('collegeName') });
      setMessage('Profile saved.');
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  }
  return <AuthCard eyebrow="YOUR FESTOS PROFILE" title={`Hello, ${user.name.split(' ')[0]}.`} description="Your email and account role are managed securely by FestOS." footer={<Link to="/">Back to campus</Link>}>
    <div className="profile-facts"><p><span>Email</span><strong>{user.email}</strong></p><p><span>Account</span><strong>{user.role} · {user.studentType ?? 'verification pending'}</strong></p><p><span>Email verified</span><strong>{user.emailVerifiedAt ? 'Yes' : 'No'}</strong></p></div>
    <form className="auth-form" onSubmit={submit}><Notice>{message}</Notice><Notice kind="error">{error}</Notice><Field label="Full name" name="name" autoComplete="name" minLength={2} maxLength={120} defaultValue={user.name} /><Field label="College or institution" name="collegeName" autoComplete="organization" minLength={2} maxLength={160} defaultValue={user.collegeName} /><button className="primary-button form-button" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save profile'} <span aria-hidden="true">↗</span></button></form>
  </AuthCard>;
}

function DevelopmentMailboxPage() {
  const [params] = useSearchParams();
  const initialEmail = params.get('email') ?? '';
  const [messages, setMessages] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function loadMailbox(event) {
    event.preventDefault(); setError(''); setBusy(true); setMessages([]);
    try {
      const email = String(new FormData(event.currentTarget).get('email') ?? '');
      const query = new URLSearchParams({ email });
      const result = await apiRequest(`/dev/mailbox?${query}`);
      setMessages(result.messages);
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  }
  return <AuthCard eyebrow="LOCAL DEVELOPMENT ONLY" title="Your local inbox." description="Messages are held in memory by the development server and removed when viewed. This inbox is disabled in production." footer={<Link to="/login">Back to sign in</Link>}>
    <form className="auth-form" onSubmit={loadMailbox}><Notice kind="error">{error}</Notice><Field label="Email address" name="email" type="email" autoComplete="email" required={false} defaultValue={initialEmail} /><button className="primary-button form-button" type="submit" disabled={busy}>{busy ? 'Checking…' : 'Check local inbox'} <span aria-hidden="true">↗</span></button></form>
    <div className="mailbox-list">{messages.map((message) => <article className="mail-preview" key={message.id}><p>{message.subject}</p><a href={message.link}>Open this one-time link →</a></article>)}{messages.length === 0 && !busy && <p className="field-hint">No unread development messages for this address.</p>}</div>
  </AuthCard>;
}

function AdminPage() {
  const { user } = useAuth();
  return <AuthCard eyebrow="FESTOS ADMIN" title="Admin access active." description={`This account has the ${user.role} role. Admin account management is limited to the documented bootstrap process.`} footer={<Link to="/profile">Back to your profile</Link>}><Notice>Admin account: {user.email}</Notice></AuthCard>;
}

function AppRoutes() {
  const { user } = useAuth();
  return <>
    <Header />
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/register" element={user ? <Navigate to="/profile" replace /> : <RegisterPage />} />
      <Route path="/login" element={user ? <Navigate to="/profile" replace /> : <LoginPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/resend-verification" element={<ResendVerificationPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/dev-mailbox" element={<DevelopmentMailboxPage />} />
      <Route path="/profile" element={<ProtectedRoute><ProfilePage /></ProtectedRoute>} />
      <Route path="/admin" element={<ProtectedRoute admin><AdminPage /></ProtectedRoute>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  </>;
}

function App() {
  return <BrowserRouter><AuthProvider><AppRoutes /></AuthProvider></BrowserRouter>;
}

createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>);
