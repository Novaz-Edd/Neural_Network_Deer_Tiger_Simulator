Markdown
# Evasion Network Lab: Predator-Prey Simulator

A high-performance 2D predator-prey simulation built with React and the HTML5 Canvas API. This project visually demonstrates how varying degrees of "neural-network depth" (scaled from 1 to 5 layers) map to the evasion intelligence and survival mechanics of prey entities.

Rather than running a live training loop, this simulation employs hand-authored steering behaviors and vector mathematics to accurately reproduce the behavioral heuristics that a neural network of a given capacity would naturally exhibit.

## 🧠 Simulation Mechanics & Intelligence Tiers

The environment consists of a single predator (Tiger) and multiple prey entities (Deer). The slider adjusts the cognitive capacity of the prey in real-time, instantly altering their evasion algorithms.

*   **Tier 1 (Layer 1) · Reflex Only:** 
    *   *Behavior:* The prey has a single input (the predator's location) and flees in a direct, straight line away from it. 
    *   *Result:* Lacks a spatial model. The prey easily traps itself in corners and is quickly caught.
*   **Tier 2 (Layers 2–3) · Wall-Aware:** 
    *   *Behavior:* Introduces a 50px spatial repulsion field along the arena boundaries. 
    *   *Result:* The prey can slide along walls, successfully escaping corners and extending survival time, but remains vulnerable to direct interception.
*   **Tier 3 (Layers 4–5) · Strategic Evasion:** 
    *   *Behavior:* The prey maps the arena via a grid system, calculating the safest open quadrant that maximizes distance from both walls and the predator. It utilizes predictive fleeing based on the predator's heading and executes tangential orbits.
    *   *Result:* Highly evasive. The prey actively baits, jukes, and runs in wide, calculated circles, drastically increasing survival rates.

## ⚙️ Technical Architecture

*   **Framework:** React.js (Bootstrapped with Vite)
*   **Rendering:** HTML5 `<canvas>` (2d context) scaled for high-DPI displays.
*   **State Management:** Core physics and simulation states bypass React's standard render cycle. Entity logic mutates directly within `useRef` hooks and a `requestAnimationFrame` loop to ensure a strictly locked 60 FPS performance without triggering unnecessary DOM re-renders.
*   **Telemetry:** Real-time HUD and survival analytics sync to React state decoupled from the physics loop (mirrored ~8x per second for efficiency).

## 🚀 Installation & Setup

To run this simulation locally, ensure you have [Node.js](https://nodejs.org/) installed.

1. **Clone the repository:**
   ```bash
   git clone [https://github.com/Novaz-Edd/Neural_Network_Deer_Tiger_Simulator.git](https://github.com/Novaz-Edd/Neural_Network_Deer_Tiger_Simulator.git)
   cd Neural_Network_Deer_Tiger_Simulator
Install dependencies:

Bash
npm install
Start the development server:

Bash
npm run dev
Open http://localhost:5173 in your browser to view the simulation.

💡 Usage
Network Depth Slider: Adjust the slider to see the prey's behavior change dynamically without restarting the simulation.

Restart Run: Resets the simulation, dropping the predator in the center and spawning a new herd of prey in a randomized ring formation.

Pause/Resume: Freezes the physics loop for analytical observation of trajectories and wall-repulsion bounds.

👨‍💻 Author
Novaz Edd
