"""Create a small, text-based sample syllabus PDF for local testing.

Usage:
    python sample_data/generate_sample.py
"""

from __future__ import annotations

from pathlib import Path

from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer


UNITS = {
    1: (
        "Foundations of Data Structures",
        [
            "This unit introduces abstract data types, asymptotic analysis, and the role of data structures in efficient computation.",
            "Arrays store elements in contiguous memory and support constant-time indexed access, while linked lists provide flexible insertion and deletion through node references. Students should compare time and space trade-offs, including cache locality and pointer overhead.",
            "Stacks follow last-in-first-out behaviour and are used in expression evaluation, backtracking, and function-call management. Queues follow first-in-first-out behaviour and support scheduling and breadth-first traversal.",
            "Asymptotic notation describes growth rates. Big-O gives an upper bound, Big-Omega gives a lower bound, and Big-Theta describes a tight bound. Common complexity classes include O(1), O(log n), O(n), O(n log n), and O(n squared).",
            "Laboratory work includes implementing dynamic arrays, singly linked lists, stacks, and circular queues, then measuring their performance on representative workloads.",
        ],
    ),
    2: (
        "Trees, Heaps and Balanced Search",
        [
            "Trees model hierarchical relationships using nodes and edges. A binary tree restricts each node to at most two children. Traversal orders include pre-order, in-order, post-order, and level-order.",
            "Binary search trees maintain the ordering property that left descendants are smaller and right descendants are larger. Search, insertion, and deletion take O(h) time, where h is tree height, and can degrade to O(n) when the tree becomes skewed.",
            "Balanced search trees such as AVL trees and red-black trees constrain height through rotations. AVL trees enforce a balance factor of -1, 0, or 1; red-black trees use colour properties and are widely used in library maps.",
            "Heaps are complete binary trees satisfying the heap-order property. A binary min-heap supports insert and extract-min in O(log n) time and underpins priority queues and heap sort.",
            "Applications include symbol tables, priority scheduling, expression trees, and range queries. Students analyse rotations and compare the practical behaviour of balanced trees and heaps.",
        ],
    ),
    3: (
        "Graphs and Graph Algorithms",
        [
            "Graphs represent relationships as vertices and edges. They may be directed or undirected, weighted or unweighted, sparse or dense. Common representations are adjacency lists and adjacency matrices.",
            "Breadth-first search explores vertices level by level and finds shortest paths in unweighted graphs. Depth-first search explores as far as possible before backtracking and supports topological sorting and cycle detection.",
            "Minimum spanning trees connect all vertices with minimum total edge weight. Kruskal's algorithm uses sorting and disjoint sets; Prim's algorithm grows a tree from a starting vertex using a priority queue.",
            "Dijkstra's algorithm finds single-source shortest paths for non-negative weights. Bellman-Ford handles negative edges and detects negative cycles. Floyd-Warshall computes all-pairs shortest paths in O(V cubed) time.",
            "Students implement traversal, topological sorting, minimum spanning trees, and shortest paths, and evaluate the assumptions and complexity of each algorithm.",
        ],
    ),
    4: (
        "Hashing, Sorting and Searching",
        [
            "Hashing maps keys to table positions using a hash function. A good hash function distributes keys uniformly and is efficient to compute. Collisions are unavoidable and must be resolved.",
            "Separate chaining stores colliding entries in linked structures. Open addressing probes alternative slots using linear probing, quadratic probing, or double hashing. Load factor strongly affects performance.",
            "Comparison sorting includes insertion sort, merge sort, quick sort, and heap sort. Merge sort guarantees O(n log n) time and is stable, while quick sort is usually fast in practice but has an O(n squared) worst case.",
            "Linear search scans a collection in O(n) time. Binary search requires a sorted array and runs in O(log n) time. Interpolation search can be faster for uniformly distributed numeric data but has different assumptions.",
            "The unit emphasises selecting appropriate algorithms, analysing stability and memory use, and validating implementations with edge cases such as duplicates and empty inputs.",
        ],
    ),
    5: (
        "Algorithm Design and Complexity",
        [
            "Algorithm design strategies include divide and conquer, greedy methods, dynamic programming, and backtracking. Each strategy makes different assumptions about subproblem structure and optimality.",
            "Divide and conquer splits a problem into independent subproblems, solves them recursively, and combines the results. Merge sort and binary search are representative examples.",
            "Greedy algorithms make locally optimal choices. They are correct only when the problem has the greedy-choice property and optimal substructure, as in activity selection and minimum spanning trees.",
            "Dynamic programming stores solutions to overlapping subproblems using memoisation or tabulation. It is appropriate for problems such as longest common subsequence, knapsack, and shortest paths with specific constraints.",
            "Complexity analysis classifies problems by resource requirements. The unit also introduces NP-completeness, reductions, and the distinction between tractable and intractable problems.",
        ],
    ),
}


def create_sample_syllabus(path: str | Path | None = None) -> Path:
    target = Path(path) if path else Path(__file__).with_name("sample_syllabus.pdf")
    target.parent.mkdir(parents=True, exist_ok=True)
    doc = SimpleDocTemplate(
        str(target),
        pagesize=A4,
        leftMargin=22 * mm,
        rightMargin=22 * mm,
        topMargin=20 * mm,
        bottomMargin=20 * mm,
        title="Sample Syllabus: Data Structures and Algorithms",
        author="University Examination Cell",
    )
    styles = getSampleStyleSheet()
    title = ParagraphStyle(
        "SampleTitle",
        parent=styles["Title"],
        fontName="Times-Bold",
        fontSize=22,
        leading=28,
        alignment=1,
    )
    subtitle = ParagraphStyle(
        "SampleSubtitle",
        parent=styles["Normal"],
        fontName="Times-Roman",
        fontSize=12,
        leading=16,
        alignment=1,
    )
    unit_heading = ParagraphStyle(
        "UnitHeading",
        parent=styles["Heading1"],
        fontName="Times-Bold",
        fontSize=18,
        leading=22,
        spaceBefore=18,
        spaceAfter=10,
    )
    body = ParagraphStyle(
        "Body",
        parent=styles["BodyText"],
        fontName="Times-Roman",
        fontSize=10.5,
        leading=15,
        spaceAfter=8,
        alignment=4,
    )
    story = [
        Spacer(1, 50 * mm),
        Paragraph("UNIVERSITY EXAMINATION CELL", title),
        Spacer(1, 8 * mm),
        Paragraph("Sample Syllabus", subtitle),
        Spacer(1, 4 * mm),
        Paragraph("<b>Data Structures and Algorithms</b>", subtitle),
        Paragraph("Course Code: CS301 &nbsp;&nbsp;|&nbsp;&nbsp; Semester: V", subtitle),
        Spacer(1, 8 * mm),
        Paragraph("Units 1 to 5", subtitle),
        PageBreak(),
        Paragraph("Table of Contents", styles["Heading1"]),
        Spacer(1, 4 * mm),
        Paragraph("Unit 1: Foundations of Data Structures ........ 3", body),
        Paragraph("Unit 2: Trees, Heaps and Balanced Search ........ 4", body),
        Paragraph("Unit 3: Graphs and Graph Algorithms ........ 5", body),
        Paragraph("Unit 4: Hashing, Sorting and Searching ........ 6", body),
        Paragraph("Unit 5: Algorithm Design and Complexity ........ 7", body),
        PageBreak(),
    ]
    for number, (title_text, paragraphs) in UNITS.items():
        story.append(Paragraph(f"UNIT {number}: {title_text}", unit_heading))
        for para in paragraphs:
            story.append(Paragraph(para, body))
        if number < 5:
            story.append(PageBreak())
    doc.build(story)
    return target


if __name__ == "__main__":
    created = create_sample_syllabus()
    print(f"Created {created}")
