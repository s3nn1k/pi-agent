(function(){
  var track = document.getElementById('track');
  var stepsBar = document.getElementById('stepsBar'), fill = document.getElementById('railFill');
  var prevBtn = document.getElementById('prev'), nextBtn = document.getElementById('next');
  var back5 = document.getElementById('back5'), fwd5 = document.getElementById('fwd5');
  var log = document.getElementById('log'), headTtl = document.getElementById('headTtl');
  var term = document.getElementById('term'), foldBtn = document.getElementById('fold');
  var slides = prepareSlides(track);
  var current = 0, sub = 0, rt;

  function hash(text){
    var result = 0;
    for (var i = 0; i < text.length; i++) result = (result * 31 + text.charCodeAt(i)) | 0;
    return Math.abs(result);
  }
  function lastStep(section){
    var last = 0;
    Array.prototype.forEach.call(section.querySelectorAll('[class]'), function(el){
      (el.className.match(/\bs\d+\b/g) || []).forEach(function(token){
        last = Math.max(last, Number(token.slice(1)));
      });
    });
    return last;
  }
  function placeWall(section, walls, previous){
    if (!walls.length) return previous;
    var index = hash(section.dataset.slug || '') % walls.length;
    if (walls[index].dataset.wall === previous && walls.length > 1) index = (index + 1) % walls.length;
    var box = document.createElement('div');
    box.className = 'wallbox';
    box.appendChild(walls[index].cloneNode(true));
    section.insertBefore(box, section.firstChild);
    return walls[index].dataset.wall;
  }
  function prepareSlides(root){
    var template = document.getElementById('walls');
    var walls = template ? template.content.querySelectorAll('[data-wall]') : [];
    var previous = null;
    var sections = Array.prototype.slice.call(root.querySelectorAll('section'));
    sections.forEach(function(s, i){
      s.classList.add('slide', 'question');
      s.dataset.step = '0';
      s.dataset.steps = String(lastStep(s) + 1);
      var q = s.querySelector(':scope > h2');
      if (q) {
        s.dataset.title = q.textContent.replace(/\s+/g, ' ').trim();
        q.classList.add('q');
        q.insertAdjacentHTML('afterbegin', '<span class="n">[' + pad(i + 1) + ']</span> ');
      }
      previous = placeWall(s, walls, previous);
    });
    return sections;
  }

  function steps(i){ return parseInt(slides[i].dataset.steps || '1', 10); }
  function pad(n){ return (n < 10 ? '0' : '') + n; }

  function renderLog(){
    var html = '<li class="root"><span class="path">./deck/</span></li>', i;
    for (i = 0; i < slides.length; i++) html += '<li class="cmd' + (i === current ? ' is-cur' : '') + '"><a class="f" href="#' + pad(i + 1) + '"><span class="n">[' + pad(i + 1) + ']</span><span class="name">' + slides[i].dataset.slug + '</span></a></li>';
    log.innerHTML = html;
  }
  function render(){
    track.style.transform = 'translateX(-' + (current * 100) + '%)';
    var n = steps(current), k = sub + 1;
    term.dataset.step = sub;
    stepsBar.textContent = '[' + '#'.repeat(k) + '-'.repeat(n - k) + ']';
    stepsBar.style.visibility = n > 1 ? 'visible' : 'hidden';
    fill.innerHTML = '<b>' + '#'.repeat(current + 1) + '</b>' + '-'.repeat(slides.length - current - 1);
    headTtl.textContent = slides[current].dataset.title || '';
    slides.forEach(function(s, i){
      s.classList.toggle('is-live', i === current);
      if (s.dataset.steps) s.dataset.step = (i === current ? sub : 0);
    });
    prevBtn.disabled = current === 0 && sub === 0;
    nextBtn.disabled = current === slides.length - 1 && sub === steps(current) - 1;
    fwd5.disabled = current === slides.length - 1; back5.disabled = current === 0;
    history.replaceState(null, '', '#' + pad(current + 1) + (sub ? '/' + (sub + 1) : ''));
    renderLog();
    fitFlow();
  }
  
  function next(){
    if (sub < steps(current) - 1) { sub++; render(); return; }
    if (current >= slides.length - 1) return;
    current++; sub = 0; render();
  }
  function prev(){
    if (sub > 0) sub--;
    else if (current > 0) { current--; sub = steps(current) - 1; }
    else return;
    render();
  }
  function go(i, s){
    current = Math.max(0, Math.min(slides.length - 1, i)); sub = Math.max(0, Math.min(steps(current) - 1, s || 0)); render();
  }
  nextBtn.addEventListener('click', next);
  prevBtn.addEventListener('click', prev);
  fwd5.addEventListener('click', function(){ go(current + 5); });
  back5.addEventListener('click', function(){ go(current - 5); });
  var fullBtn = document.getElementById('full');
  function toggleFull(){
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
  }
  fullBtn.addEventListener('click', toggleFull);
  document.addEventListener('fullscreenchange', refit);

  
  function fitFlow(){
    var slide = slides[current], csSlide = getComputedStyle(slide);
    var availW = slide.clientWidth - parseFloat(csSlide.paddingLeft) - parseFloat(csSlide.paddingRight);
    var availH = slide.clientHeight - parseFloat(csSlide.paddingTop) - parseFloat(csSlide.paddingBottom);
    Array.prototype.forEach.call(slide.querySelectorAll('pre:not(.wallbox *), ul.chain:not(.wallbox *)'), function(el){
      el.style.fontSize = '';
      var needW = el.scrollWidth, needH = el.scrollHeight;
      if (!needW || !needH || !availW || !availH) return;
      var fit = Math.min(availW / needW, availH / needH);
      var scale = fit < 1 ? fit * 0.98 : 1;
      if (scale < 0.99 || scale > 1.01) el.style.fontSize = (parseFloat(getComputedStyle(el).fontSize) * scale).toFixed(2) + 'px';
    });
  }
  function refit(){ setTimeout(fitFlow, 150); }
  function toggleFold(){
    term.classList.toggle('folded');
    foldBtn.textContent = term.classList.contains('folded') ? '[+]' : '[-]';
    fitFlow();
  }
  foldBtn.addEventListener('click', toggleFold);

  
  document.addEventListener('keydown', function(e){
    if (e.metaKey || e.altKey) return;
    var k = e.key;
    if (e.ctrlKey) {
      if (k === 'd' || k === 'D') { e.preventDefault(); go(current + 5); }
      else if (k === 'u' || k === 'U') { e.preventDefault(); go(current - 5); }
      else if (k === 'e' || k === 'E') { e.preventDefault(); toggleFold(); }
      else if (k === 'f' || k === 'F') { e.preventDefault(); toggleFull(); }
      return;
    }
    if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'PageDown' || k === ' ' || k === 'l' || k === 'j' || k === 'L' || k === 'J') { e.preventDefault(); next(); }
    else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp' || k === 'h' || k === 'k' || k === 'H' || k === 'K') { e.preventDefault(); prev(); }
    else if (k === 'Home') { e.preventDefault(); go(0); }
    else if (k === 'End') { e.preventDefault(); go(slides.length - 1); }
    else if (k === '[') { e.preventDefault(); toggleFold(); }
  });

  var x0 = null;
  document.addEventListener('touchstart', function(e){ x0 = e.touches[0].clientX; }, {passive:true});
  document.addEventListener('touchend', function(e){
    if (x0 === null) return;
    var dx = e.changedTouches[0].clientX - x0;
    if (Math.abs(dx) > 60) (dx < 0 ? next : prev)();
    x0 = null;
  }, {passive:true});

  function afterFonts(){ fitFlow(); }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(afterFonts); else afterFonts();
  window.addEventListener('resize', function(){ clearTimeout(rt); rt = setTimeout(refit, 150); });

  
  function fromHash(){
    var m = /^#(\d+|[a-z0-9-]+)(?:\/(\d+))?$/.exec(location.hash);
    if (!m) return;
    var i = /^\d+$/.test(m[1]) ? +m[1] - 1 : slides.findIndex(function(s){ return s.dataset.slug === m[1]; });
    if (i < 0) return;
    go(i, m[2] ? +m[2] - 1 : 0);
  }
  fromHash();
  window.addEventListener('hashchange', fromHash);
  if (!location.hash) render();
})();
