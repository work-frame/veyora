/**
 * Runs before the homepage is drawn, so it is a plain script in <head>.
 * The opening curtain plays once per visit; home.css does the rest without JavaScript.
 */
(function () {
  var root = document.documentElement;
  root.classList.add('has-js');
  try {
    if (sessionStorage.getItem('veyora_intro_seen')) root.classList.add('intro-seen');
    else sessionStorage.setItem('veyora_intro_seen', '1');
  } catch (error) {
    root.classList.add('intro-seen');
  }
})();
