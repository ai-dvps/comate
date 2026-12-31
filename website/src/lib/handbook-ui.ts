const menu = document.querySelector<HTMLButtonElement>('.book-menu button')!;
const index = document.getElementById('book-index')!;
const input = index.querySelector('input')!;
const links = Array.from(index.querySelectorAll<HTMLAnchorElement>('[data-section]'));
const zh = document.documentElement.lang.startsWith('zh');

function toggle(open: boolean) {
  menu.setAttribute('aria-expanded', String(open));
  index.classList.toggle('open', open);
}
menu.addEventListener('click', () => toggle(!index.classList.contains('open')));
document.addEventListener('click', event => {
  const target = event.target as Element;
  if (target.closest('.book-menu')) return;
  if (!index.contains(target) || target.closest('a')) toggle(false);
});

function search() {
  const terms = input.value.trim().toLowerCase().split(/\s+/);
  for (const link of links) link.hidden = !terms.every(term => link.dataset.search!.includes(term));
  for (const chapter of index.querySelectorAll<HTMLElement>('.chapter')) {
    chapter.hidden = !chapter.querySelector('a:not([hidden])');
  }
  document.getElementById('no-match')!.hidden = links.some(link => !link.hidden);
}
input.addEventListener('input', search);
input.addEventListener('keydown', event => {
  if (event.key === 'Enter') links.find(link => !link.hidden)?.click();
});
document.addEventListener('keydown', event => {
  if (event.key === '/' && event.target !== input && !event.metaKey && !event.ctrlKey && !event.altKey) {
    event.preventDefault();
    if (menu.offsetWidth) toggle(true);
    input.focus();
    input.select();
  }
  if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  if (event.target === input && input.value) {
    event.preventDefault();
    input.value = '';
    search();
  } else if (index.classList.contains('open')) {
    toggle(false);
    menu.focus();
  } else input.blur();
});

const contents = Array.from(document.querySelectorAll<HTMLAnchorElement>('.book-toc a[href^="#"]'));
const anchors = contents.map(link => document.getElementById(decodeURIComponent(link.hash.slice(1))));
let active = -1;
function highlight() {
  let selected = 0;
  anchors.forEach((element, i) => {
    if (element && element.getBoundingClientRect().top <= 155) selected = i;
  });
  if (selected === active) return;
  active = selected;
  contents.forEach((link,i) => link.classList.toggle('reading-now', i === active));
  links.forEach(link => link.classList.toggle('reading-now', link.hash !== '' && link.hash === contents[active]?.hash));
}
highlight();
window.addEventListener('scroll', highlight, { passive: true });
const current = index.querySelector<HTMLElement>('[aria-current]');
if (current) {
  const scroller = index.querySelector<HTMLElement>('.chapters')!;
  if (current.offsetTop > scroller.clientHeight) scroller.scrollTop = current.offsetTop - scroller.clientHeight / 2;
}

for (const code of document.querySelectorAll('.lesson pre > code, .lesson td:first-child > code:only-child')) {
  const container = code.parentElement!;
  const button = document.createElement('button');
  const label = zh ? '复制' : 'Copy';
  button.textContent = label;
  if (container.tagName === 'TD') button.setAttribute('aria-label', label + ' ' + code.textContent);
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code.textContent ?? '');
      button.textContent = zh ? '已复制' : 'Copied';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      button.textContent = zh ? '已选中，请手动复制' : 'Selected. Copy manually';
    }
    setTimeout(() => { button.textContent = label; }, 2200);
  });
  container.append(button);
}
export {};
