# AndroidForge web app

A static web app for the phone's browser. It talks straight to GitHub's API with a fine-grained token
that stays in the browser, so there is no server to run:

- list, search and create private repositories
- browse files, edit and save them as commits
- paste an AI answer with several files, check it for missing project files and cut-off code, save all as one commit
- Build APK: adds `.github/workflows/androidforge-build.yml` to the repo once, starts it on GitHub Actions,
  shows progress, and unzips the finished APK in the browser for download

A browser cannot compile Android apps, so the build itself runs on GitHub Actions in the user's own repository.
Host the folder on any static host (for example GitHub Pages). It needs no build step.
