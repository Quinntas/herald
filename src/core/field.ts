/**
 * Whether a title is in the line of work someone is after, before anyone reads the posting. A
 * senior engineer's searches also bring product managers, testers and jobs built on a language the
 * candidate never used; those say so in the title.
 */

const FIELDS: [RegExp, string][] = [
  [/\b(product|project|program|delivery|account|community|office) (manager|owner)\b|\bgerente\b|\bpm\b|\bscrum master\b/i, "a manager role"], // prettier-ignore
  [/\b(engineering|software engineering|development|data science) manager\b|\bmanager,? (of )?(software )?engineering\b|\bdirector\b|\bvp\b|\bvice president\b/i, "a people-management role"], // prettier-ignore
  [/\bsales\b|\baccount executive\b|\bcustomer (success|support|experience)\b|\bpre-?sales\b|\bmarketing\b|\brecruit(er|ing|ment)\b|\bgtm\b|\bgrowth (manager|lead)\b|\bpartnerships?\b|\bsolutions? consultant\b/i, "a commercial role"], // prettier-ignore
  [/\b(support|analytics|solutions?|integrations?) engineer\b/i, "a support, analytics or pre-sales role"], // prettier-ignore
  [
    /\b(product|ux|ui|graphic|visual|web) ?(\/ ?\w+ )?designer\b|\bdesign engineer\b/i,
    "a design role",
  ],
  [/\bqa\b|\bquality (assurance|engineer)\b|\btester\b|\bsdet\b|\btest (automation )?engineer\b/i, "a testing role"], // prettier-ignore
  [/\b(security|cybersecurity|appsec|soc|penetration|red team|offensive) (operations )?(engineer|analyst|architect|specialist|researcher)\b|\bpentest/i, "a security role"], // prettier-ignore
  [/\b(network|mechanical|electrical|hardware|firmware|embedded|rf|civil|industrial|manufacturing) (\w+ )?engineer\b/i, "another kind of engineering"], // prettier-ignore
  [/\b(business|data|project|systems|support|projetos|dados|sistemas|suporte) analyst\b|\banalista\b/i, "an analyst role"], // prettier-ignore
];

/** Each language or platform with every way titles and CVs write it. */
const STACKS: [title: RegExp, name: string, cv?: RegExp][] = [
  [/\bjava\b(?! ?script)|\bspring( boot)?\b/i, "Java"],
  [/(?<!\w)\.net\b|\bc#|\bdot ?net\b/i, ".NET"],
  [/\bruby\b|\brails\b/i, "Ruby"],
  [/\bphp\b|\blaravel\b/i, "PHP"],
  [/\bgolang\b|\bGo\b(?= (engineer|developer|backend)|\)|,|\/|$)/, "Go", /\bgolang\b|\bGo\b/],
  [/\brust\b/i, "Rust"],
  [/\bscala\b/i, "Scala"],
  [/\bkotlin\b/i, "Kotlin"],
  [/\bclojure\b/i, "Clojure"],
  [/\belixir\b/i, "Elixir"],
  [/(?<!\w)c\+\+/i, "C++"],
  [/\bflutter\b/i, "Flutter"],
  [/\breact native\b/i, "React Native"],
  [/\bios\b|\bswift\b/i, "iOS"],
  [/\bandroid\b/i, "Android"],
  [/\bsalesforce\b|\bapex\b/i, "Salesforce"],
  [/\bsap\b|\babap\b/i, "SAP"],
  [/\bservicenow\b/i, "ServiceNow"],
  [/\bdynamics\b|\bpower platform\b|\bcopilot studio\b/i, "Microsoft Dynamics"],
  [/\bcobol\b|\bmainframe\b/i, "Mainframe"],
  [/\bwordpress\b|\bdrupal\b|\bmagento\b/i, "a CMS"],
  [/\bdatabricks\b|\bsnowflake\b/i, "a data warehouse"],
];
const PLAIN = /\bpython\b|\btypescript\b|\bjavascript\b|\bnode(\.?js)?\b|\breact(?! native)\b|\bnext\.?js\b/i; // prettier-ignore

const PLAIN_EACH = [/\bpython\b/i, /\btypescript\b/i, /\bjavascript\b/i];
const times = (text: string, { source, flags }: RegExp) =>
  [...text.matchAll(new RegExp(source, `${flags}g`))].length;

/**
 * Why a title is not for them, or null when it may be. `wanted` is what they search for, so
 * someone after QA jobs keeps QA jobs; `cv` decides on languages, and without one they all pass.
 */
export function offField(title: string, wanted: string, cv: string): string | null {
  // "Engineering Manager, Senior Backend Engineer": one role that fits is enough.
  const roles = title.split(/,|;|\+(?!\+)| & | \/ | and | - (?=senior|staff|lead)/i);
  const reasons = roles
    .filter((role) =>
      /engineer|developer|architect|manager|designer|desenvolvedor|engenheir/i.test(role),
    )
    .map((role) => offRole(role, wanted, cv));
  if (reasons.length > 1 && reasons.includes(null)) return null;
  return offRole(title, wanted, cv);
}

function offRole(title: string, wanted: string, cv: string): string | null {
  const field = FIELDS.find(([pattern]) => pattern.test(title) && !pattern.test(wanted));
  if (field) return `This is ${field[1]}`;
  if (!cv.trim()) return null;
  const asked = STACKS.filter(([pattern]) => pattern.test(title));
  // Named in passing, beside languages that come up over and over, is not what they work with. In
  // a CV that names each one once, they all count.
  const most = Math.max(...PLAIN_EACH.map((pattern) => times(cv, pattern)));
  const known = ([pattern, , inCv = pattern]: (typeof STACKS)[number]) => {
    const count = times(cv, inCv);
    return pattern.test(wanted) || count > 2 || (count > 0 && count * 2 > most);
  };
  if (!asked.length || asked.some(known)) return null;
  // "Python/Golang": one language they do know is enough.
  if (PLAIN.test(title)) return null;
  return `Built on ${asked.map(([, name]) => name).join(" and ")}, which your CV hardly mentions`;
}
