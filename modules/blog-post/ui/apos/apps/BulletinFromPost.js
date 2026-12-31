// The "Fill the bulletin box" button on a published blog post (LGC-228). The
// server decides everything (which box, which Sunday, whether the week may
// still be changed); this only sends the click and says what came back.
// Never signs off or prints.
/* global apos */
export default function () {
  apos.bus.$on('church-bulletin-from-post', async ({ doc }) => {
    try {
      const result = await apos.http.post(`/bulletin/from-post/${encodeURIComponent(doc._id)}`, {
        body: {},
        busy: true
      });
      await apos.notify(result.action === 'already' ? 'church:bulletinFromPostAlready' : 'church:bulletinFromPostDone', {
        type: result.action === 'already' ? 'warning' : 'success',
        interpolate: { date: result.weekLabel },
        buttons: [
          {
            type: 'event',
            label: 'church:bulletinFromPostOpen',
            name: 'church-bulletin-open',
            data: { url: result.editUrl }
          }
        ]
      });
    } catch (error) {
      const message = error && error.body && error.body.message;
      await apos.notify(message || 'church:bulletinFromPostFailed', {
        type: 'danger',
        localize: !message
      });
    }
  });
  apos.bus.$on('church-bulletin-open', ({ url }) => {
    window.location.href = url;
  });
}
