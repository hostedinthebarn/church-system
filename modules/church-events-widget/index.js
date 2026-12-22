// The standard Events block (LGC-141): an editor drops it on any page. It shows
// "Upcoming events" (a list or cards, filtered by group, count and how far
// ahead) or "One event" the editor picked. What may show is decided by
// churchCalendar.eventsBlock: public events only, never members-only ones.
// The home page's Upcoming Events uses the same partial (views/_block.html).
module.exports = {
  extend: '@apostrophecms/widget-type',
  options: {
    label: 'church:eventsBlockWidgetLabel',
    icon: 'calendar-icon'
  },
  fields: {
    add: {
      mode: {
        type: 'select',
        label: 'church:eventsBlockMode',
        def: 'upcoming',
        choices: [
          {
            label: 'church:eventsBlockModeUpcoming',
            value: 'upcoming'
          },
          {
            label: 'church:eventsBlockModeOne',
            value: 'one'
          }
        ]
      },
      heading: {
        type: 'string',
        label: 'church:eventsBlockHeading'
      },
      layout: {
        type: 'select',
        label: 'church:eventsBlockLayout',
        def: 'list',
        choices: [
          {
            label: 'church:eventsBlockLayoutList',
            value: 'list'
          },
          {
            label: 'church:eventsBlockLayoutCards',
            value: 'cards'
          }
        ],
        if: { mode: 'upcoming' }
      },
      group: {
        type: 'select',
        label: 'church:eventsBlockGroup',
        choices: 'groupChoices',
        if: { mode: 'upcoming' }
      },
      limit: {
        type: 'integer',
        label: 'church:eventsBlockLimit',
        def: 3,
        min: 1,
        max: 12,
        if: { mode: 'upcoming' }
      },
      daysAhead: {
        type: 'integer',
        label: 'church:eventsBlockDaysAhead',
        help: 'church:eventsBlockDaysAheadHelp',
        def: 365,
        min: 1,
        max: 730,
        if: { mode: 'upcoming' }
      },
      includeRegular: {
        type: 'boolean',
        label: 'church:eventsBlockIncludeRegular',
        def: false,
        if: { mode: 'upcoming' }
      },
      _event: {
        type: 'relationship',
        label: 'church:eventsBlockEvent',
        withType: '@apostrophecms/event',
        max: 1,
        if: { mode: 'one' }
      },
      showImage: {
        type: 'boolean',
        label: 'church:eventsBlockShowImage',
        def: true
      },
      showAddToCalendar: {
        type: 'boolean',
        label: 'church:eventsBlockShowAddToCalendar',
        def: true
      },
      showCalendarLink: {
        type: 'boolean',
        label: 'church:eventsBlockShowCalendarLink',
        def: true
      },
      emptyText: {
        type: 'string',
        label: 'church:eventsBlockEmptyText',
        help: 'church:eventsBlockEmptyHelp'
      }
    }
  },
  methods(self) {
    return {
      // Every group by name, with "All groups" first.
      async groupChoices(req) {
        const choices = await self.apos.event.groupChoices(req);
        return choices.map(choice => (choice.value === ''
          ? {
            ...choice,
            label: 'church:eventsBlockAllGroups'
          }
          : choice));
      }
    };
  },
  extendMethods(self) {
    return {
      async load(_super, req, widgets) {
        await _super(req, widgets);
        // Each event's JSON-LD is written once per page, however many blocks
        // show it; members-only events never get this far.
        const seen = req.data.churchEventsLdSeen || (req.data.churchEventsLdSeen = new Set());
        for (const widget of widgets) {
          const eventId = widget.eventIds && widget.eventIds[0]
            ? widget.eventIds[0]
            : widget._event && widget._event[0] && widget._event[0].aposDocId;
          const block = await self.apos.churchCalendar.eventsBlock(req, {
            mode: widget.mode,
            group: widget.group,
            limit: widget.limit,
            daysAhead: widget.daysAhead,
            includeRegular: widget.includeRegular,
            eventId
          });
          const fresh = block.pieces.filter(piece => !seen.has(piece.aposDocId));
          fresh.forEach(piece => seen.add(piece.aposDocId));
          widget.block = {
            ...block,
            layout: widget.mode === 'one' ? 'one' : (widget.layout || 'list'),
            heading: widget.heading || '',
            emptyText: widget.emptyText || '',
            showImage: widget.showImage !== false,
            showAddToCalendar: widget.showAddToCalendar !== false,
            showCalendarLink: widget.showCalendarLink !== false,
            jsonLd: fresh.length
              ? self.apos.modules['church-site'].eventJsonLd(req.data, fresh)
              : ''
          };
        }
      }
    };
  }
};
