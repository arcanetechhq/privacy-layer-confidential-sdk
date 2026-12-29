type Child = Node | string;

/** Text always goes in as text, so a name from a file cannot become a part of the page. */
export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), options);
  node.append(...children);
  return node;
}

export const field = (label: string, control: HTMLElement): HTMLElement =>
  element('label', { className: 'field' }, element('span', {}, label), control);

export const facts = (rows: readonly (readonly [string, Child])[]): HTMLElement =>
  element(
    'dl',
    {},
    ...rows.flatMap(([name, value]) => [
      element('dt', {}, name),
      element('dd', {}, value),
    ]),
  );

/** A member: the name from the copy, if the team gave one, and always the whole address. */
export const person = (
  address: string,
  names: Readonly<Record<string, string>> = {},
): HTMLElement => {
  const name = Object.hasOwn(names, address) ? names[address] : undefined;
  return element(
    'span',
    { className: 'person' },
    ...(name ? [element('strong', {}, name)] : []),
    element('code', {}, address),
  );
};

export const list = (items: readonly Child[], className = ''): HTMLElement =>
  element('ul', { className }, ...items.map((item) => element('li', {}, item)));

export function show(...content: Child[]): void {
  document.querySelector('main')?.replaceChildren(...content);
  scrollTo(0, 0);
}

/** Remembers what is on the page, with everything typed into it, and returns a button that shows it again. */
export function wayBack(): () => HTMLButtonElement {
  const main = document.querySelector('main');
  const content = [...(main?.childNodes ?? [])];
  const secrets =
    main?.querySelectorAll<HTMLInputElement>('input[type=password]') ?? [];
  return () => {
    // The next page is ready, so the password is not needed any more.
    for (const input of secrets) {
      input.value = '';
    }
    return action(
      '← Back',
      () => {
        show(...(content as HTMLElement[]));
        tell('');
      },
      'back',
    );
  };
}

/** After something was sent, what was on the page before is no longer true. */
export const closeWayBack = (): void => {
  document.querySelector('button.back')?.remove();
};

export function tell(text: string, kind: 'error' | 'done' | 'busy' | '' = ''): void {
  const status = document.querySelector<HTMLElement>('#status');
  if (status) {
    status.textContent = text;
    status.className = kind;
  }
}

/** Nodes of the network answer with plain objects, not with errors. */
function tellFailure(error: unknown): void {
  const hasMessage = typeof error === 'object' && error !== null && 'message' in error;
  tell(String(hasMessage ? error.message : error), 'error');
}

/** A button that shows its failure. Nothing else can be pressed while it works. */
export function action(
  label: string,
  run: () => Promise<void> | void,
  className = '',
): HTMLButtonElement {
  const button = element('button', { type: 'button', className }, label);
  button.addEventListener('click', () => {
    const others = [...document.querySelectorAll<HTMLButtonElement>('main button')];
    const paused = others.filter(({ disabled }) => !disabled);
    for (const other of paused) {
      other.disabled = true;
    }
    tell('Working…', 'busy');
    Promise.resolve()
      .then(run)
      .catch(tellFailure)
      .finally(() => {
        for (const other of paused) {
          other.disabled = false;
        }
      });
  });
  return button;
}

/** A field for one file or for several. */
export function files(
  read: (texts: string[]) => Promise<void> | void,
  isMultiple = false,
): HTMLInputElement {
  const input = element('input', {
    type: 'file',
    accept: '.json,application/json',
    multiple: isMultiple,
  });
  input.addEventListener('change', () => {
    tell('');
    Promise.all([...(input.files ?? [])].map((file) => file.text()))
      .then(read)
      .catch(tellFailure)
      .finally(() => {
        input.value = '';
      });
  });
  return input;
}

export function save(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  element('a', { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}
