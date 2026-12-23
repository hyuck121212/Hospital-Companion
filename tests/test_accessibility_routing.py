import unittest
from starter.accessibility_routing import Edge, solve

class AccessTests(unittest.TestCase):
    def test_pass_through(self):
        g={"s":[Edge("a",1,20,kind="board",access="step_free")],
           "a":[Edge("stairs_station",2,kind="ride")],
           "stairs_station":[Edge("g",1,10,kind="alight", access="stairs"),Edge("b",3,kind="ride")],
           "b":[Edge("g",2,30,kind="alight",access="step_free")],"g":[]}
        self.assertEqual(solve(g,"s","g")["nodes"],["s","a","stairs_station","b","g"])
        self.assertEqual(solve(g,"s","g",avoid_stairs=False)["walk_m"],30)
    def test_unknown_or_outage(self):
        g={"s":[Edge("g",1,10),Edge("g",2,10,access="step_free",outage=True)],"g":[]}
        self.assertIsNone(solve(g,"s","g"))
    def test_minimal_walk_with_time_bound(self):
        g={"s":[Edge("g",10,500,access="step_free"),Edge("g",20,100,access="step_free"),Edge("g",60,1,access="step_free")],"g":[]}
        self.assertEqual(solve(g,"s","g")["walk_m"],100)
        self.assertEqual(solve(g,"s","g",max_extra_minutes=5)["walk_m"],500)
    def test_transfer(self):
        g={"s":[Edge("g",5,10,kind="transfer",access="stairs"),Edge("g",15,100,kind="transfer",access="step_free")],"g":[]}
        self.assertEqual(solve(g,"s","g")["minutes"],15)
if __name__ == "__main__":
    unittest.main()
