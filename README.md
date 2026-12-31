# Revma translations

The texts of your website or app in every language, as files. You can:

- **check** them: what is missing, where a `{name}` got lost, where a `<b>` is not closed;
- **correct** them on the website itself, with a free Chrome add-on;
- **convert** them to another type: Laravel, JSON, YAML, Android, iPhone and more;
- **pull** them from a Revma project, if you have one.

**You do not need Revma or an account.** There is nothing to set up. You need [Node](https://nodejs.org) 20 or newer.

## Start

1. Get this repository: press **Use this template** or **Fork** on GitHub, or download it.
2. Delete the example files in `texts/` and put yours there. Any type from the table below works.
3. Run:

   ```bash
   node bin/translations.mjs check
   ```

The type and the languages are found out from your files. `ERROR` has to be fixed, `missing` still has to be translated,
`look at` may be fine. A file that cannot be read is named with its line, and the others are still checked. Your files can also stay where they are: `node bin/translations.mjs check path/to/your/lang`.

Every text has a short name, its **alias**, the same in every language:

```
texts/en.json   "nav.home": "Home"
texts/de.json   "nav.home": "Startseite"
```

To add a language, copy `en.json`, name it with the code of the language (`fr.json`) and translate it. Leave `{name}` and `<b>` as they are.

## Correct the texts on the website itself

With the **Revma Admin** add-on for Chrome, version 0.18.0 or newer. It works without Revma, and your files never leave your browser.

1. Click the Revma icon on any website, then **No Revma? Use your translation files**.
2. Press **Add your files** and drop your folder on the page.
3. Write the address of the website that shows these texts. Press **Open the website and scan** and allow it.
4. Rest the pointer on a text to approve it. Click a text to change it. Press `M` to write the missing ones.
5. Press **2 changes**, then **Download the files**. Put them back over the old ones.

## Convert to another type

```bash
node bin/translations.mjs convert texts out --to laravel-php
```

This reads `texts` and writes Laravel files into a new folder `out`. Your own files are never changed. Placeholders are written
the way the new type wants them (`{name}` becomes `:name` in Laravel); add `--placeholders keep` to leave them alone.

| Type | `--to` | Looks like |
|---|---|---|
| Laravel, PHP files | `laravel-php` | `lang/en/messages.php` |
| Laravel, JSON files | `laravel-json` | `lang/en.json` |
| JSON with levels (i18next, vue-i18n, next-intl) | `json` | `locales/en.json` |
| JSON with one level | `json-flat` | `locales/en.json` |
| YAML for Rails | `yaml-rails` | `config/locales/en.yml` |
| YAML (Symfony and others) | `yaml` | `translations/messages.en.yaml` |
| gettext | `po` | `locale/de/LC_MESSAGES/messages.po` |
| Flutter | `arb` | `lib/l10n/app_en.arb` |
| iPhone and Mac | `strings` | `en.lproj/Localizable.strings` |
| Android | `android` | `res/values-de/strings.xml` |
| Java | `properties` | `messages_de.properties` |
| Table | `csv` | `translations.csv` |

`examples/` has the same seven texts in each of them. Not possible: XLIFF, `.resx`, `.stringsdict`, `.xcstrings`, and texts inside
`.js` or `.ts` files. Laravel files are read as text and never run, so a file with code in it (`env('APP_NAME')`) is refused, with the line.

## With a Revma project (optional)

```bash
node bin/translations.mjs pull my-project
```

`my-project` is the short name of your project, the part before `.revma.so`. No password or token is needed: these are the texts every
visitor of your website can read. Add `--dry-run` to only see what would happen.

- **It says that the project does not say which languages it has?** Name them: `--languages en,de`.
- **Revma wins.** It goes one way: a text that you changed only here is changed back by the next pull. Change it in Revma instead.
- **"Not written"** lists texts that Revma has no translation for, or one that is the same as the original (such as "OK"). If it is right
  that way, write it in the file yourself: it then stays.
- Texts that only the files have are kept and listed. A language that is still a draft in Revma is not there yet.

### Every morning, by itself

GitHub can do the pull once a day and open a pull request when something changed. In the **Settings** of your repository:

1. **Secrets and variables → Actions → Variables → New repository variable**: name `REVMA_PROJECT`, value the short name of your project.
2. **Actions → General → Workflow permissions**: tick **Allow GitHub Actions to create and approve pull requests**.
3. Try it now: **Actions → Pull from Revma → Run workflow**.

Without the variable it does nothing.

## Settings (only if you want them)

Everything works without. To not write the same thing every time, make a file `translations.json` with any of these:

```json
{ "project": "my-project", "languages": ["en", "de"], "folder": "texts" }
```

`type`, `source` (the language the others are translated from) and `rules` (`"revma"`: only simple markup, as in Revma) can be there too.

## Never put a password in these files

This repository needs none. If you make yours public, everybody can read every text in it.

## For developers

`npm test` runs the tests. `vendor/` holds unchanged copies of the code in the Revma Admin add-on, so both always say the same.
Change it there, then run `node scripts/update-vendor.mjs <folder of the add-on>`.

## Licence

MIT, see `LICENSE`.
