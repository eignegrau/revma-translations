# Revma translations

The texts of a website or app in every language, as files you can keep in GitHub. You can:

- **check** them: which texts are missing, where a `{name}` got lost, where a `<b>` is not closed;
- **convert** them to another type: Laravel, JSON, YAML, Android, iPhone and more;
- **pull** them out of a Revma project, by hand or every morning by itself;
- **correct them on the website itself** with the Revma Admin browser add-on.

You need [Node](https://nodejs.org) 20 or newer. There is nothing else to install.

## The files

Every text has a short name, its **alias**, such as `nav.home`. The alias is the same in every language:

```
texts/en.json   "nav.home": "Home"
texts/de.json   "nav.home": "Startseite"
texts/el.json   "nav.home": "Αρχική"
```

The texts in `texts/` now are examples. Delete them and put your own there, or pull them from Revma (below).

**Add a text:** write it in `en.json`, then in the others. **Add a language:** copy `en.json`, name it with the code of
the language (`fr.json`, `pt-BR.json`) and translate it. Leave `{name}` and `<b>` as they are: the website needs them.

## Check

```bash
node bin/translations.mjs check
```

It lists every language. `ERROR` has to be fixed, `missing` still has to be translated, `look at` may be fine. Another folder works too:
`node bin/translations.mjs check path/to/your/lang`.

Add `--strict` if a missing text should count as an error, and `--rules revma` if the texts are going into Revma, which accepts only
simple markup (`<b> <i> <em> <strong> <br>` and links).

## Convert to another type

```bash
node bin/translations.mjs convert texts out --to laravel-php
```

This reads `texts` and writes Laravel files into a new folder `out`. Your own files are never changed. The placeholders are
written the way the new type wants them (`{name}` becomes `:name` in Laravel); `--placeholders keep` leaves them alone.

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

## Correct the texts on the website itself

With the **Revma Admin** add-on for Chrome (version 0.18.0 or newer). You need no Revma account for this, and the files never leave your browser.

1. Click the Revma icon on any website, then **No Revma? Use your translation files**.
2. Press **Add your files** and drop the folder `texts` (or your own `lang` folder) on the page.
3. Write the address of the website that shows these texts. Press **Open the website and scan** and allow it.
4. Rest the pointer on a text to approve it. Click a text to change it. Press `M` to write the missing ones.
5. Press **2 changes**, then **Download the files**. Put them back over the old ones here.
6. Look at the difference with `git diff`, run `check`, and commit.

The add-on can also give you all texts of your Revma project as files: the same page, at the bottom.

## Pull the texts from Revma

1. Open `translations.json` and write the short name of your project. It is the part before `.revma.so`:

   ```json
   "project": "my-project"
   ```

2. Run:

   ```bash
   node bin/translations.mjs pull
   ```

New texts are added, changed ones are changed, and the rest of each file stays as it is. No password is needed: these are the
texts every visitor of your website can read. Add `--dry-run` to only see what would happen.

Good to know:

- **It says "does not say which languages it has"?** Write them in `translations.json`: `"languages": ["en", "de"]`.
- **"Not written"** lists texts Revma has no translation for, or one that is the same as the original (such as "OK"). Revma does not say
  which of the two it is. If it is right that way, write it in the file yourself: it then stays.
- **Texts only the files have** are kept and listed. Delete them yourself if you no longer need them.
- **Revma wins:** a text that you changed only here is changed back by the next pull. It goes one way, from Revma to
  the files. To change a text for good, change it in Revma (in Notion, or with the add-on on your connected website).
- A language that is still a draft in Revma is not there yet.

## Every morning, by itself

`.github/workflows/pull-from-revma.yml` does the pull on GitHub once a day and opens a pull request when something changed. You read it and
press Merge. To switch it on, in the **Settings** of your repository on GitHub:

1. **Secrets and variables → Actions → Variables → New repository variable**: name `REVMA_PROJECT`, value the short name of your project.
2. **Actions → General → Workflow permissions**: tick **Allow GitHub Actions to create and approve pull requests**.
3. Try it now: **Actions → Pull from Revma → Run workflow**.

No token of Revma is needed, so there is none to keep. GitHub Actions is free for public repositories; private ones have a monthly
allowance. `check.yml` checks the texts on every pull request that a person opens; for the one the morning job opens, the result is in its text.

## Settings

`translations.json`: `type` (from the table), `source` (the language the others are translated from), `folder`, `revma.project`, and `rules`
(`"revma"` for the strict rules). `REVMA_PROJECT` and `REVMA_PLATFORM` from the environment come before what is in the file.

## For developers

`npm test` runs the tests. `vendor/` is the code of the Revma Admin extension that reads and checks the files, as unchanged copies, so both always say the same.
Change it there, then run `node scripts/update-vendor.mjs <…/extensions/revma-admin>`; it prints the checksums the extension's own test needs.

## Licence

MIT, see `LICENSE`.
