# Session Activity Viz

A live, animated picture of everything a Claude Code session does: the calls it makes, the files it touches, the hooks that run and the places it reaches. The mod only watches the session and never changes it.

## Language

### The drawing

**Viz**:
The whole live drawing shown in the pane, from the first Hub to the last Pulse.
_Avoid_: Web, spider web, graph, map, dashboard

**Hub**:
The circle that stands for one agent. The main session is the first Hub, and each subagent gets its own Hub tied to the Hub that spawned it.
_Avoid_: Center, root, session node

**Lane**:
A category of Activity that a Hub reaches out to, such as Model, Files, Shell, Web, Hooks, MCP, Agents, Skills or Permissions.
_Avoid_: Channel, category, branch

**Web**:
The Lane for the internet: fetches and searches. Never the name of the drawing.
_Avoid_: Network, internet, browser

**Strand**:
The line that runs from a Hub toward a Lane. Pulses travel along it.
_Avoid_: Thread, web thread, edge, link, wire

**Node**:
One concrete thing on a Lane, such as a single file, URL, hook event or MCP server. It grows brighter the more it is touched and dims when idle.
_Avoid_: Dot, item, vertex

### What happens in the session

**Activity**:
One observed thing the session did or received, such as a model call, a tool call, a hook run or a file touch.
_Avoid_: Event, call, action

**Pulse**:
The animation of one Activity travelling along a Strand: outbound when the Activity starts, returning when it finishes, and in a different color when it fails.
_Avoid_: Packet, spark, signal, animation
