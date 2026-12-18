# Growth

{% filter workspace_type label="Workspaces" default="real" %}

How many teams are signing up, and how many of them pay.

{% number signups %}
{% number paid_signups %}
{% number mrr %}
{% number paid_share %}

{% metric signups %}

{% metric signups_by_plan %}

{% list latest_signups %}

# Revenue

Paid signups are new workspaces that start on Starter or Growth.

{% metric paid_signups %}

Snapshots record how things stand each day, so their history starts the day
they were added.

{% metric mrr %}

{% metric paid_share %}

{% metric workspaces_by_plan %}

# Usage

Credits add up how much work workspaces ask for, not just how many there are.

{% metric credits_used %}
