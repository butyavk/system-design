type Task = { time: number; order: number; run: () => void };
const earlier = (a: Task, b: Task) => a.time < b.time || (a.time === b.time && a.order < b.order);

// Stable priority queue. A callback can schedule another callback at the same instant.
export class Clock {
  now = 0;
  private order = 0;
  private heap: Task[] = [];

  after(delay: number, run: Task['run']) {
    const heap = this.heap;
    const task = { time: this.now + delay, order: this.order++, run };
    let i = heap.length;
    while (i > 0) {
      const parent = (i - 1) >>> 1;
      if (!earlier(task, heap[parent])) break;
      heap[i] = heap[parent];
      i = parent;
    }
    heap[i] = task;
  }

  step() {
    const heap = this.heap;
    const next = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      let i = 0;
      while (2 * i + 1 < heap.length) {
        let child = 2 * i + 1;
        if (child + 1 < heap.length && earlier(heap[child + 1], heap[child])) child++;
        if (!earlier(heap[child], last)) break;
        heap[i] = heap[child];
        i = child;
      }
      heap[i] = last;
    }
    this.now = next.time;
    next.run();
  }
}
