/**
 * The Show/Hide button of one password field. The password is hidden until someone asks for it.
 * The button's own aria-label says which field it belongs to, such as "Show password".
 */
export function initPasswordToggle(inputId, buttonId) {
  const input = document.getElementById(inputId);
  const button = document.getElementById(buttonId);
  if (!input || !button) return;
  button.addEventListener('click', () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    button.textContent = show ? 'Hide' : 'Show';
    button.setAttribute('aria-label', button.getAttribute('aria-label').replace(/^(Show|Hide)/, button.textContent));
  });
}
