name: Refresh Easy Curiosity Facts

on:
  workflow_dispatch:
    inputs:
      override_count:
        description: "0 = Keep exact old file count (1M total), or enter 1000 for a quick test"
        required: true
        default: "0"

permissions:
  contents: write

jobs:
  update-raw-facts:
    runs-on: ubuntu-latest
    timeout-minutes: 360

    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Set up Python
        uses: actions/setup-python@v5
        with:
          python-version: "3.11"

      - name: Replace Old Facts with Easy Curiosity Facts
        run: |
          python scripts/update_curiosity_facts.py \
            --raw-dir "raw_facts" \
            --override-count ${{ github.event.inputs.override_count }}

      - name: Commit and Push Updated raw_facts
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "github-actions[bot]@users.noreply.github.com"
          git add raw_facts/
          git commit -m "Update raw_facts with easy-to-understand curiosity facts" || echo "No changes"
          git push
