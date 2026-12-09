package VehicleModel {
    private import ScalarValues::*;

    attribute def Torque :> Real;

    port def FuelPort { out item fuel : Fuel; }
    port def TorquePort { out attribute torque : Torque; }
    port def DrivePort;
    item def Fuel;

    interface def EngineMount {
        end p1 : TorquePort;
        end p2 : ~TorquePort;
    }

    part def Vehicle {
        attribute mass : Real;
        port drive : DrivePort;
    }
    part def Car :> Vehicle {
        attribute wheels : Integer = 4;
    }
    part def Engine {
        attribute displacement : Real;
        port torqueOut : TorquePort;
        port fuelIn : ~FuelPort;
    }
    part def ElectricEngine :> Engine;
    part def FuelTank { port fuelOut : FuelPort; }
    part def Transmission { port torqueIn : ~TorquePort; port torqueOut : TorquePort; }
    part def Axle { port torqueIn : ~TorquePort; }
    part def Wheel;

    part car : Car {
        part engine : Engine;
        part tank : FuelTank;
        part transmission : Transmission;
        part rearAxle : Axle {
            part leftWheel : Wheel;
            part rightWheel : Wheel;
        }
        ref driver;

        flow of Fuel from tank.fuelOut.fuel to engine.fuelIn.fuel;
        interface : EngineMount connect p1 ::> engine.torqueOut to p2 ::> transmission.torqueIn;
        connect transmission.torqueOut to rearAxle.torqueIn;
        port axleDrive : DrivePort;
        bind drive = axleDrive;
    }

    requirement def MassRequirement {
        doc /* The total mass shall be less than the maximum. */
        attribute massActual : Real;
        attribute massLimit : Real;
        require constraint { massActual <= massLimit }
    }
    requirement vehicleMass : MassRequirement;
    requirement engineMass : MassRequirement;
    satisfy vehicleMass by car;

    action def Drive {
        action ignite;
        action accelerate;
        action brake;
        first ignite then accelerate;
        first accelerate then brake;
    }

    item def StartSignal;
    item def StopSignal;
    state def EngineStates {
        entry; then off;
        state off;
        state on;
        transition off_to_on first off accept StartSignal then on;
        transition on_to_off first on accept StopSignal then off;
    }

    // views defined in the model (toolbar: "Model views")
    view def PartsView :> StandardViewDefinitions::GeneralView {
        filter @SysML::PartDefinition or @SysML::PartUsage;
    }
    view vehicleStructure : PartsView {
        expose VehicleModel::**;
    }
    view carInterconnection : StandardViewDefinitions::InterconnectionView {
        expose car;
    }
}
