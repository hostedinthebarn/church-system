// "Fill the bulletin box" from a published blog post (LGC-228, from LGC-131).
//
// Scott's weekly update is a blog post. Once it is published, the button on
// the post adds its summary and its web address to the week's bulletin, so
// the office doesn't retype it. Build choices (Gary, 2026-12-30):
//   - the box is Announcements, the one hand box that is a list of notices;
//   - the week is the Sunday on or after the post's date;
//   - the item goes AFTER whatever the box holds and never over it;
//   - the box is flagged "drafted" like every box the system writes, and
//     stays unconfirmed until a person edits or confirms it.
// It never signs off, never prints and never changes the status, and it
// refuses a week that is signed off or printed. A post with no published
// version writes nothing at all.
const logic = require('@church-system/bulletin-logic');

const BOX = 'announcements';
const POST_TYPE = 'blog-post';

// A refusal, in the church's words: `code` is the i18n key's end.
function refuse(self, req, code, interpolate) {
  return self.apos.error('invalid', req.t(`church:bulletinFromPost${code}`, interpolate));
}

// The post's address as a reader outside would type it. The calendar's rule:
// the site's base URL when it has one; otherwise the request's own host, but
// never in production, where a wrong host would be printed.
function absoluteUrl(self, req, path) {
  if (/^https?:\/\//.test(path)) {
    return path;
  }
  if (self.apos.baseUrl) {
    return new URL(path, self.apos.baseUrl).toString();
  }
  if (process.env.NODE_ENV !== 'production' && typeof req.get === 'function' && req.get('host')) {
    return `${req.protocol}://${req.get('host')}${path}`;
  }
  return '';
}

// `postId` is the post's id as the editor has it (draft or published). Only
// the published version counts.
async function fillFromPost(self, req, postId) {
  const posts = self.apos.modules[POST_TYPE];
  const docId = String(postId || '').split(':')[0];
  const reader = self.apos.task.getReq({
    ...(req.user ? { user: req.user } : {}),
    locale: req.locale || 'en',
    mode: 'published'
  });
  const post = docId ? await posts.find(reader, { aposDocId: docId }).toObject() : null;
  if (!post) {
    throw refuse(self, req, 'NotPublished');
  }
  const summaryField = (posts.schema || []).find(field => field.name === 'summary') || {};
  const url = post._url ? absoluteUrl(self, req, post._url) : '';
  const made = logic.postItem({
    summary: post.summary,
    url,
    ...(summaryField.max ? { max: summaryField.max } : {})
  });
  if (made.error) {
    throw refuse(self, req, {
      'no-summary': 'NoSummary',
      'summary-too-long': 'TooLong',
      'no-url': 'NoUrl'
    }[made.error], { max: summaryField.max || logic.POST_SUMMARY_MAX });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(post.publishedOn || '')) {
    throw refuse(self, req, 'NoDate');
  }
  const weekOf = logic.sundayOnOrAfter(post.publishedOn);

  // Everything written from here is the system's, whoever clicked: the
  // bulletin module flags text saved under an `aposAi` request.
  const acting = self.apos.task.getReq({
    ...(req.user ? { user: req.user } : {}),
    mode: req.mode,
    aposAi: true
  });
  const doc = await self.findWeek(acting, weekOf);
  if (doc && doc.status !== 'draft') {
    throw refuse(self, req, 'Locked', { date: logic.longDate(weekOf) });
  }
  const result = {
    weekOf,
    postId: post.aposDocId,
    box: BOX
  };
  const added = logic.appendItem({
    existing: doc && doc[BOX],
    item: made.text,
    url
  });
  if (!added.added) {
    return {
      ...result,
      action: 'already'
    };
  }
  const next = doc || {
    ...self.newInstance(),
    title: `Bulletin ${weekOf}`,
    weekOf,
    status: 'draft'
  };
  next[BOX] = added.text;
  // Keep what an earlier carry-over flag listed; the save flags the box again.
  const flagged = ((doc && doc.drafted) || []).find(item => item.field === BOX);
  acting.bulletinCarried = { [BOX]: (flagged && flagged.carried) || '[]' };
  await (next._id ? self.update(acting, next) : self.insert(acting, next));
  return {
    ...result,
    action: 'filled'
  };
}

module.exports = {
  fillFromPost,
  BOX
};
