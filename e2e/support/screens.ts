import { globSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Page } from './test.ts';

const repository = join(import.meta.dirname, '../..');

/** Every address of the web application and every tab of a profile, from the features themselves. */
export function routesOfTheApplication(): string[] {
  return globSync('apps/web/src/features/*/feature.tsx', { cwd: repository }).flatMap((file) =>
    [...readFileSync(join(repository, file), 'utf8').matchAll(/\bpath: '([^']+)'/g)].map(
      ([, path]) => (path!.startsWith('/') ? path! : `/members/:id/${path}`),
    ),
  );
}

const textsOf = (language: string) => {
  const texts = new Map<string, string>();
  const collect = (value: unknown, key: string): void => {
    if (typeof value === 'string') texts.set(key, value);
    else {
      for (const [name, child] of Object.entries(value as object)) collect(child, `${key}.${name}`);
    }
  };
  const directory = join(repository, 'packages/shared/locales', language);
  for (const file of globSync('*.json', { cwd: directory })) {
    collect(JSON.parse(readFileSync(join(directory, file), 'utf8')), basename(file, '.json'));
  }
  return texts;
};

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** What an English text looks like on a page, whatever stands in its gaps. */
const patterns = (() => {
  const amharic = textsOf('am');
  return (
    [...textsOf('en')]
      .filter(([key, text]) => amharic.get(key) !== text && !text.includes('$t('))
      // Each language is offered in its own words.
      .filter(([key]) => !/^preferences\.language(Name|s\.)/.test(key))
      // With little but a gap, a text would look like any other.
      .filter(([, text]) => /[A-Za-z]{2}/.test(text.replace(/{{.*?}}/g, '')))
      .map(([key, text]) => ({
        key,
        pattern: new RegExp(
          `^${text
            .split(/{{.*?}}/)
            .map(escaped)
            .join('.+?')}$`,
        ),
      }))
  );
})();

/** The English texts of the application that can be seen, or heard from a screen reader. */
export async function englishOn(page: Page): Promise<string[]> {
  const shown = await page.evaluate(() => {
    const found = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const parent = walker.currentNode.parentElement!;
      if (!parent.closest('script, style')) found.add(walker.currentNode.textContent!);
    }
    for (const name of ['aria-label', 'title', 'placeholder', 'alt', 'data-label']) {
      for (const element of document.querySelectorAll(`[${name}]`)) {
        found.add(element.getAttribute(name)!);
      }
    }
    return [document.title, ...found].map((text) => text.replace(/\s+/g, ' ').trim());
  });
  return shown.flatMap((text) => {
    const match = patterns.find(({ pattern }) => pattern.test(text));
    return match ? [`${match.key}: ${text}`] : [];
  });
}

/** How far the page itself can be moved sideways, in pixels. A table may scroll within itself. */
export const sidewaysOn = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/**
 * Goes through the page with the Tab key alone, and gives what is wrong: a control that is never
 * reached, comes in another order than on the page, or does not show that it has the focus.
 */
export async function keyboardProblemsOn(page: Page): Promise<string[]> {
  const count = await page.evaluate(() => {
    const isShown = (element: Element) =>
      element.checkVisibility({ visibilityProperty: true }) && element.getClientRects().length > 0;
    const groups = new Set<string>();
    const controls = [
      ...document.querySelectorAll<HTMLElement>(
        'a[href], button, input, select, textarea, summary, [tabindex="0"]',
      ),
    ].filter((element) => {
      if (element.matches(':disabled') || !isShown(element)) return false;
      if (!(element instanceof HTMLInputElement) || element.type !== 'radio') return true;
      // The Tab key goes to one button of a group: the chosen one, or the first.
      const group = document.querySelectorAll<HTMLInputElement>(
        `input[type=radio][name="${CSS.escape(element.name)}"]`,
      );
      const chosen = [...group].find(({ checked }) => checked);
      if (chosen ? chosen !== element : groups.has(element.name)) return false;
      groups.add(element.name);
      return true;
    });
    controls.forEach((element, index) => (element.dataset.order = String(index)));
    // So that the first press of Tab goes to the first control.
    document.body.tabIndex = -1;
    document.body.focus();
    document.body.removeAttribute('tabindex');
    return controls.length;
  });
  const problems: string[] = [];
  const reached = new Set<number>();
  let before = -1;
  for (let press = 0; press < count + 5 && reached.size < count; press++) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null;
      if (!element || element === document.body) return null;
      // An option shows on its frame that the button within it has the focus.
      const isMarked = (one: Element | null): boolean => {
        if (!one) return false;
        const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(one);
        return (outlineStyle !== 'none' && parseFloat(outlineWidth) >= 2) || boxShadow !== 'none';
      };
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return {
        order: element.dataset.order === undefined ? null : Number(element.dataset.order),
        says: `${element.tagName} ${(element.getAttribute('aria-label') ?? element.textContent ?? '').slice(0, 40)}`,
        isMarked: isMarked(element) || isMarked(element.closest('label')),
        isInSight: right > 0 && bottom > 0 && left < innerWidth && top < innerHeight,
      };
    });
    if (!focused) continue;
    // Within a field for a time, the browser marks its own little button, which a page cannot see.
    const isWithinSameField = focused.order !== null && focused.order === before;
    if (!focused.isMarked && !isWithinSameField) {
      problems.push(`no sign of the focus: ${focused.says}`);
    }
    if (!focused.isInSight) problems.push(`focus out of sight: ${focused.says}`);
    if (focused.order === null) continue;
    // A field for a date or a time takes several presses, one for each of its parts.
    if (focused.order < before) problems.push(`out of order: ${focused.says}`);
    before = focused.order;
    reached.add(focused.order);
  }
  if (reached.size < count) {
    const missed = await page.evaluate(
      (seen) =>
        [...document.querySelectorAll<HTMLElement>('[data-order]')]
          .filter(({ dataset }) => !seen.includes(Number(dataset.order)))
          .map((element) => element.outerHTML.slice(0, 120)),
      [...reached],
    );
    problems.push(...missed.map((element) => `never reached: ${element}`));
  }
  return problems;
}
