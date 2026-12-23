import unittest
from starter.route_baseline import Edge, solve

class TestRoute(unittest.TestCase):
    def setUp(self):
        # Fictional graph. Separate event nodes encode time and trip state.
        self.g = {"start": [Edge("direct", 25, 2), Edge("transfer", 18, 4, 1)],
                  "direct": [Edge("goal", 0)], "transfer": [Edge("goal", 0)], "goal": []}
    def test_fastest(self):
        r = solve(self.g, "start", "goal", 0, 0)
        self.assertEqual(r["nodes"], ["start", "transfer", "goal"])
        self.assertEqual(r["minutes"], 18)
    def test_fewer_transfers(self):
        r = solve(self.g, "start", "goal", 1, 8)
        self.assertEqual(r["nodes"], ["start", "direct", "goal"])
        self.assertEqual(r["transfers"], 0)
    def test_unreachable(self):
        self.assertIsNone(solve(self.g, "goal", "start"))
    def test_invalid_costs(self):
        with self.assertRaises(ValueError): Edge("x", -1)
        with self.assertRaises(ValueError): Edge("x", 1, 2)
        with self.assertRaises(ValueError): solve(self.g, "start", "goal", -1)
    def test_same_node(self):
        self.assertEqual(solve(self.g, "start", "start")["minutes"], 0)

if __name__ == "__main__":
    unittest.main()
