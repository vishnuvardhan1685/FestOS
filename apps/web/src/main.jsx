import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

function App() {
  return (
    <main className="page-shell">
      <nav className="topbar" aria-label="Main navigation">
        <a className="brand" href="#home" aria-label="FestOS home"><span className="brand-mark">F</span> festos</a>
        <span className="campus-label"><span className="status-dot" /> IIIT Sri City</span>
        <a className="nav-link" href="mailto:events@iiits.in">For organizers <span aria-hidden="true">↗</span></a>
      </nav>

      <section className="hero" id="home">
        <div className="hero-copy">
          <p className="eyebrow"><span className="eyebrow-line" /> YOUR CAMPUS, IN SESSION</p>
          <h1>Make room<br />for <em>what’s next.</em></h1>
          <p className="hero-description">The good ideas, the big stages, the last-minute plans. Find your next campus event and save your place.</p>
          <a className="primary-button" href="#discover">Explore campus events <span aria-hidden="true">↗</span></a>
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

      <section className="discover" id="discover">
        <div><p className="eyebrow muted">A LITTLE SOMETHING FOR EVERYONE</p><h2>Your campus is <em>calling.</em></h2></div>
        <div className="discover-right"><p>Talks, performances, workshops and everything in between. The next good thing starts here.</p><a className="text-link" href="mailto:events@iiits.in">See what’s happening <span aria-hidden="true">→</span></a></div>
      </section>
      <footer><span>FESTOS <span className="footer-star">✳</span> IIIT SRI CITY</span><span>THE CAMPUS IS YOURS.</span></footer>
    </main>
  );
}

createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>);
