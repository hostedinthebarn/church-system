// The office's weekly task list (LGC-208). The church keeps it in plain
// collections, not in Apostrophe documents, so there is no draft and nothing to
// publish: a tick or a new task is saved the way the site's own /tasks screen saves
// it. What protects it is the tasks module's own rule (office administrators only,
// checked inside `list`, `tick`, `untick` and `addOneOff`), so these tools call it
// with the signed-in person's own request and the site decides. Claude supplies a
// task id, a title, a day and an owner id; the week is always the current one, and
// the person is always the one who signed in, never one named in the input.
const ID = {
  type: 'string',
  minLength: 1,
  maxLength: 200,
  description: 'The task\'s id, from tasks_this_week.'
};

module.exports = {
  register(self) {
    const { ai } = self.apos;
    ai.addTool({
      name: 'tasks_this_week',
      label: 'This week\'s task list',
      description: 'Lists this week\'s office tasks: what is open, what is done and by whom, who owns each, and ' +
        'when it is due. Also lists the people a task can be given to. The office only. Read only.',
      kind: 'query',
      tags: [ 'mcp' ],
      input: {
        type: 'object',
        properties: {},
        additionalProperties: false
      },
      handler: 'church-mcp:tasksThisWeek'
    });
    ai.addTool({
      name: 'task_tick',
      label: 'Tick off a task',
      description: 'Marks one of this week\'s tasks done, under the signed-in person\'s name. Use the id from ' +
        'tasks_this_week. Past weeks cannot be changed. The office only.',
      kind: 'action',
      tags: [ 'mcp' ],
      input: {
        type: 'object',
        properties: { id: ID },
        required: [ 'id' ],
        additionalProperties: false
      },
      handler: 'church-mcp:taskTick'
    });
    ai.addTool({
      name: 'task_untick',
      label: 'Untick a task',
      description: 'Takes the tick off one of this week\'s tasks, for one ticked by mistake. Use the id from ' +
        'tasks_this_week. Past weeks cannot be changed. The office only.',
      kind: 'action',
      tags: [ 'mcp' ],
      input: {
        type: 'object',
        properties: { id: ID },
        required: [ 'id' ],
        additionalProperties: false
      },
      handler: 'church-mcp:taskUntick'
    });
    ai.addTool({
      name: 'task_add',
      label: 'Add a one-off task',
      description: 'Adds a one-off task to this week\'s list, as the site\'s own "add a task" form does. Give a ' +
        'title; a weekday (such as friday) and an owner id from tasks_this_week are optional. The office only.',
      kind: 'action',
      tags: [ 'mcp' ],
      input: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            minLength: 1,
            maxLength: 200
          },
          day: {
            type: 'string',
            maxLength: 20,
            description: 'A weekday, such as friday.'
          },
          owner: {
            type: 'string',
            maxLength: 200,
            description: 'A person\'s id, from tasks_this_week.'
          }
        },
        required: [ 'title' ],
        additionalProperties: false
      },
      handler: 'church-mcp:taskAdd'
    });
  },

  methods(self) {
    const tasks = () => {
      const module = self.apos.modules.tasks;
      if (!module || typeof module.list !== 'function') {
        throw self.refuse('This site has no weekly tasks list.');
      }
      return module;
    };

    const done = item => ({
      id: item.id,
      title: item.title,
      done: item.done,
      doneBy: item.doneBy,
      doneAt: item.doneAt
    });

    return {
      async tasksThisWeek(req, args) {
        return self.churchTool('tasks_this_week', req, args, {}, async acting => {
          const module = tasks();
          const week = await module.list(acting);
          const people = await module.officePeople();
          const names = new Map(people.map(person => [ person.id, person.name ]));
          return {
            weekStart: week.weekStart,
            open: week.items.filter(item => !item.done).length,
            items: week.items.map(item => ({
              id: item.id,
              title: item.title,
              kind: item.kind,
              dueDate: item.dueDate,
              fromLastWeek: item.fromLastWeek,
              owner: item.owner,
              ownerName: item.owner ? (names.get(item.owner) ?? null) : null,
              done: item.done,
              doneBy: item.doneBy,
              doneAt: item.doneAt
            })),
            people: [ ...names ].map(([ id, name ]) => ({
              id,
              name
            }))
          };
        });
      },

      async taskTick(req, args) {
        return self.churchTool('task_tick', req, args, {}, async acting => {
          const module = tasks();
          const items = await module.tick(acting, module.currentWeekStart(), args.id);
          return done(items.find(entry => entry.id === args.id));
        });
      },

      async taskUntick(req, args) {
        return self.churchTool('task_untick', req, args, {}, async acting => {
          const module = tasks();
          const items = await module.untick(acting, module.currentWeekStart(), args.id);
          return done(items.find(entry => entry.id === args.id));
        });
      },

      async taskAdd(req, args) {
        return self.churchTool('task_add', req, args, {}, async acting => {
          const item = await tasks().addOneOff(acting, {
            title: args.title,
            day: args.day,
            owner: args.owner
          });
          return {
            id: item.id,
            title: item.title,
            kind: item.kind,
            dueDate: item.dueDate,
            owner: item.owner
          };
        });
      }
    };
  }
};
