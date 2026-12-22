import test from 'node:test';
import assert from 'node:assert/strict';
import { SLIDE, renderSlide } from '../src/index.js';
import { FIT_SCRIPT } from '../src/slide.js';

const colors = {
  background: '#59256d',
  titleTop: '#f2b134',
  titleMain: '#c8a2d9',
  datePill: '#f2b134',
  dateInk: '#1b1b1b',
  namePill: '#fff',
  nameInk: '#000000'
};
const words = { titleTop: 'This week\'s', titleMain: 'Birthdays & Anniversaries', empty: 'None this week' };

test('a 16:9 slide: the title, a date pill beside each day\'s names, colours as given', () => {
  assert.deepEqual(SLIDE, { width: 1920, height: 1080 });
  const html = renderSlide({
    ...words,
    colors,
    fontCss: '@font-face{font-family:Jost}',
    rows: [
      { date: '2026-12-28', label: 'Dec. 28th', names: [ 'Mo <Monday>', 'M/M T. Long' ] },
      { date: '2027-01-02', label: 'Jan. 2nd', names: [ 'Sal Saturday' ] }
    ]
  });
  assert.match(html, /<html lang="en">/);
  assert.match(html, /width: 1920px; height: 1080px/);
  assert.match(html, /<span class="top">This week&#39;s<\/span><span class="main">Birthdays &amp; Anniversaries<\/span>/);
  assert.match(html, /<li class="row"><span class="date">Dec\. 28th<\/span><span class="names"><span>Mo &lt;Monday&gt;<\/span><span>M\/M T\. Long<\/span><\/span><\/li>/);
  assert.match(html, /background: #59256d/);
  assert.match(html, /@font-face\{font-family:Jost\}/);
  assert.ok(html.includes(FIT_SCRIPT), 'the fit script runs when there are rows');
  assert.doesNotMatch(html, /None this week/);
});

test('an empty week is a plain slide that says so, with no fit script', () => {
  const html = renderSlide({ ...words, colors, lang: 'es' });
  assert.match(html, /<p class="empty">None this week<\/p>/);
  assert.match(html, /<html lang="es">/);
  assert.ok(!html.includes(FIT_SCRIPT));
});

test('a colour that is not a hex colour is refused, so nothing reaches the CSS', () => {
  for (const bad of [ 'red', '#12', 'url(x)', '#fff; } body { x', '', undefined ]) {
    assert.throws(() => renderSlide({ ...words, colors: { ...colors, namePill: bad } }), /namePill must be a hex colour/);
  }
  assert.throws(() => renderSlide({ ...words }), /background must be a hex colour/);
});
